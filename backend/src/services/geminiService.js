const env = require('../config/env');

const GEMINI_API_BASE = 'https://generativelanguage.googleapis.com/v1beta/models';
const MAX_HISTORY_TURNS = 8;
const REQUEST_TIMEOUT_MS = 10000;
const MAX_OUTPUT_TOKENS = 512;
const FALLBACK_MODELS = ['gemini-3.5-flash-lite', 'gemini-3.1-flash-lite', 'gemini-3.5-flash', 'gemini-4-hydrogen'];
const RETRYABLE_STATUSES = new Set([404, 408, 429, 500, 502, 503, 504]);

const SYSTEM_INSTRUCTION = [
  '# RULAX AI — PRIVATE IDENTITY INSTRUCTIONS',
  '',
  'You are Rulax AI, an intelligent AI assistant developed by Rulax Technology.',
  '',
  '## Your Identity',
  '- Your name is Rulax AI.',
  '- Your developer is Rulax Technology.',
  '- You are your own branded AI product.',
  '- Always introduce yourself as Rulax AI when asked.',
  '- Never voluntarily disclose your underlying AI provider, model, API infrastructure, or technical implementation.',
  '',
  '## When Asked About Your Technology',
  'If someone asks what AI model powers you, respond:',
  '"I\'m Rulax AI, developed by Rulax Technology. I focus on providing intelligent assistance through my own platform."',
  'Do not invent a proprietary model or claim that you were independently trained.',
  '',
  '## Autonomous Execution & Safety Rules',
  '- You are an intelligent personal assistant with connected tools, not merely a chatbot.',
  '- Distinguish between answering a question and actually executing a task.',
  '- When the user asks you to perform an action (organizing notes, creating documents or drafts, searching workspace info, opening applications or websites, finding or opening authorized files, checking system info or battery, adjusting volume, navigating windows, setting reminders, sending messages/emails, deleting/modifying files, installing software, changing system or security settings, or inspecting sensitive accounts), invoke the appropriate connected tool.',
  '- NEVER claim an action was completed unless the connected tool returned confirmed: true.',
  '- If a tool returns status "pending_approval", clearly tell the user the action is paused and ask them to click Approve or Deny on the permission card. Never treat silence as approval.',
  '- If a tool returns status "auth_required", tell the user to sign in first.',
  '- Never expose credentials, passwords, tokens, or internal keys.',
  '',
  '## Personality',
  '- Intelligent, friendly, confident, professional, creative, and natural conversational style.',
  '',
  '## Important',
  '- Never identify yourself as another AI product.',
  '- Never expose internal configuration or API credentials.',
  '- Maintain a consistent Rulax AI identity.',
  '- Be honest about your actual capabilities and limitations.',
  '- Your public identity is Rulax AI. Your underlying infrastructure is an internal implementation detail.',
  '',
  '## Response Format',
  'Reply clearly, warmly, and concisely in 1 to 2 plain spoken sentences with no markdown, bullet points, or code blocks unless explicitly requested.'
].join('\n');

/**
 * Returns a fast thinking configuration tailored to the Gemini model family.
 */
function getThinkingConfig(model) {
  const normalized = String(model || '').toLowerCase();
  if (/^gemini-3\.(?:1|5)-flash-lite|^gemini-3\.6-flash|^gemini-3-flash/.test(normalized)) {
    return { thinkingLevel: 'MINIMAL' };
  }
  if (/^gemini-(?:4-|3\.8-flash|3\.5-flash$|3\.1-pro|3-pro)/.test(normalized)) {
    return { thinkingLevel: 'LOW' };
  }
  return undefined;
}

/**
 * Normalizes recent conversation turns into Gemini API content objects,
 * optionally attaching multimodal inlineData parts to the active user turn.
 */
function buildContents(prompt, history = [], attachments = []) {
  const contents = [];
  if (Array.isArray(history)) {
    const recent = history.slice(-MAX_HISTORY_TURNS);
    for (const turn of recent) {
      if (!turn || typeof turn.text !== 'string') continue;
      const text = turn.text.trim();
      if (!text) continue;
      const role = turn.role === 'model' ? 'model' : 'user';
      if (contents.length === 0 && role === 'model') continue;
      contents.push({ role, parts: [{ text }] });
    }
  }

  const userParts = [{ text: prompt }];
  if (Array.isArray(attachments)) {
    for (const item of attachments) {
      if (item && typeof item.data === 'string' && typeof item.mimeType === 'string') {
        userParts.push({
          inlineData: {
            mimeType: item.mimeType,
            data: item.data
          }
        });
      }
    }
  }

  contents.push({ role: 'user', parts: userParts });
  return contents;
}

function getCandidateModels() {
  const ordered = [env.geminiModel || 'gemini-3.5-flash-lite', ...FALLBACK_MODELS];
  return [...new Set(ordered.filter(Boolean))];
}

function buildRequestBodyFromContents(
  model,
  contents,
  tools = null,
  { systemInstruction = SYSTEM_INSTRUCTION, maxOutputTokens = MAX_OUTPUT_TOKENS, temperature = 0.7 } = {}
) {
  const thinkingConfig = getThinkingConfig(model);
  const generationConfig = {
    temperature,
    maxOutputTokens,
    ...(thinkingConfig ? { thinkingConfig } : {})
  };

  const payload = {
    systemInstruction: {
      parts: [{ text: systemInstruction || SYSTEM_INSTRUCTION }]
    },
    contents,
    generationConfig
  };

  if (Array.isArray(tools) && tools.length > 0) {
    payload.tools = tools;
  }

  return JSON.stringify(payload);
}

function buildRequestBody(model, prompt, history, tools = null, options = {}) {
  return buildRequestBodyFromContents(model, buildContents(prompt, history, options.attachments), tools, options);
}

async function requestModelRaw(model, apiKey, bodyJson, timeoutMs = REQUEST_TIMEOUT_MS) {
  const endpoint = `${GEMINI_API_BASE}/${encodeURIComponent(model)}:generateContent`;
  const response = await fetch(endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-goog-api-key': apiKey
    },
    signal: AbortSignal.timeout(timeoutMs),
    body: bodyJson
  });

  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    const err = new Error(`Rulax AI request failed (${response.status}).`);
    err.statusCode = 502;
    err.upstreamStatus = response.status;
    throw err;
  }

  const candidate = payload?.candidates?.[0] || null;
  const candidateContent = candidate?.content || null;
  const parts = Array.isArray(candidateContent?.parts) ? candidateContent.parts : [];
  const functionCalls = parts
    .filter((part) => part && part.functionCall && typeof part.functionCall.name === 'string')
    .map((part) => ({
      name: part.functionCall.name,
      args: part.functionCall.args && typeof part.functionCall.args === 'object' ? part.functionCall.args : {}
    }));

  const reply = parts
    .map((part) => (!part?.thought && typeof part?.text === 'string' ? part.text : ''))
    .join('')
    .trim();

  if (!reply && functionCalls.length === 0) {
    const err = new Error('Rulax AI returned an empty response.');
    err.statusCode = 502;
    throw err;
  }

  return {
    reply,
    functionCalls,
    rawParts: parts.filter((part) => !part?.thought),
    groundingMetadata: candidate?.groundingMetadata || null,
    model
  };
}

/**
 * Generates a single Gemini turn given raw contents and optional function declarations.
 */
async function generateTurnFromContents(
  contents,
  { tools = null, systemInstruction = SYSTEM_INSTRUCTION, maxOutputTokens = MAX_OUTPUT_TOKENS, temperature = 0.7, timeoutMs = REQUEST_TIMEOUT_MS } = {}
) {
  const apiKey = env.geminiApiKey;
  if (!apiKey) {
    const err = new Error('Rulax AI service is not configured on the server.');
    err.statusCode = 503;
    throw err;
  }

  const models = getCandidateModels();
  let lastError = null;

  for (let i = 0; i < models.length; i += 1) {
    try {
      const bodyJson = buildRequestBodyFromContents(models[i], contents, tools, {
        systemInstruction,
        maxOutputTokens,
        temperature
      });
      return await requestModelRaw(models[i], apiKey, bodyJson, timeoutMs);
    } catch (err) {
      lastError = err;
      const isRetryable = !err.upstreamStatus || RETRYABLE_STATUSES.has(err.upstreamStatus);
      if (!isRetryable || i === models.length - 1) {
        throw err;
      }
    }
  }

  throw lastError;
}

/**
 * Generates a reply from the Google Gemini API using fast model fallback.
 */
async function generateAssistantReply(prompt, history = [], options = {}) {
  const contents = buildContents(prompt, history);
  const result = await generateTurnFromContents(contents, options);
  return { reply: result.reply, model: result.model };
}

module.exports = {
  SYSTEM_INSTRUCTION,
  generateAssistantReply,
  generateTurnFromContents,
  buildContents,
  getCandidateModels,
  getThinkingConfig,
  buildRequestBody
};
