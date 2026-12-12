const { generateTurnFromContents } = require('../services/geminiService');

const MAX_ATTACHMENTS = 3;
const MAX_ATTACHMENT_BYTES = 4 * 1024 * 1024;

const SUPPORTED_IMAGE_MIME_TYPES = new Set([
  'image/png',
  'image/jpeg',
  'image/jpg',
  'image/webp',
  'image/gif'
]);

const SUPPORTED_DOCUMENT_MIME_TYPES = new Set([
  'application/pdf',
  'text/plain',
  'text/markdown',
  'text/csv',
  'application/json',
  'text/javascript',
  'application/javascript',
  'text/x-python',
  'text/html',
  'text/css'
]);

function isSupportedMimeType(mimeType) {
  const normalized = String(mimeType || '').toLowerCase().trim();
  return SUPPORTED_IMAGE_MIME_TYPES.has(normalized) || SUPPORTED_DOCUMENT_MIME_TYPES.has(normalized);
}

/**
 * Validates and normalizes multimodal attachments (images, screenshots, PDFs, text/code docs).
 */
function normalizeAttachments(attachments = []) {
  if (!Array.isArray(attachments) || attachments.length === 0) return [];
  if (attachments.length > MAX_ATTACHMENTS) {
    const err = new Error(`At most ${MAX_ATTACHMENTS} attachments can be analyzed per turn.`);
    err.statusCode = 400;
    throw err;
  }

  return attachments.map((att, idx) => {
    if (!att || typeof att !== 'object') {
      const err = new Error(`Attachment #${idx + 1} is invalid.`);
      err.statusCode = 400;
      throw err;
    }

    const mimeType = String(att.mimeType || '').toLowerCase().trim();
    if (!isSupportedMimeType(mimeType)) {
      const err = new Error(
        `Unsupported file type "${mimeType || 'unknown'}". Supported types: PNG, JPEG, WEBP, GIF, PDF, TXT, MD, CSV, JSON, JS, PY, HTML, CSS.`
      );
      err.statusCode = 400;
      throw err;
    }

    let rawData = String(att.data || '').trim();
    const dataUrlPrefix = /^data:[^;]+;base64,/i;
    if (dataUrlPrefix.test(rawData)) {
      rawData = rawData.replace(dataUrlPrefix, '');
    }

    if (!rawData) {
      const err = new Error(`Attachment "${att.name || idx + 1}" has empty content.`);
      err.statusCode = 400;
      throw err;
    }

    const approxBytes = Math.floor((rawData.length * 3) / 4);
    if (approxBytes > MAX_ATTACHMENT_BYTES) {
      const err = new Error(
        `Attachment "${att.name || idx + 1}" exceeds the 4 MB size limit.`
      );
      err.statusCode = 400;
      throw err;
    }

    return {
      name: String(att.name || `attachment-${idx + 1}`).slice(0, 120),
      mimeType: mimeType === 'image/jpg' ? 'image/jpeg' : mimeType,
      data: rawData,
      kind: SUPPORTED_IMAGE_MIME_TYPES.has(mimeType) ? 'image' : 'document',
      sizeBytes: approxBytes
    };
  });
}

const VISION_SYSTEM_INSTRUCTION = [
  'You are Rulax AI Visual & Document Intelligence, developed by Rulax Technology.',
  'Analyze the attached image(s), screenshot(s), diagram(s), or document(s) carefully.',
  'Extract key text/data accurately, explain diagrams or UI design clearly, and diagnose software errors visible in screenshots.',
  'Never guess unreadable text or fabricate details not present in the attachment.'
].join('\n');

/**
 * Vision & Document Understanding Engine using Gemini multimodal inlineData.
 */
const VisionEngine = {
  SUPPORTED_IMAGE_MIME_TYPES,
  SUPPORTED_DOCUMENT_MIME_TYPES,
  normalizeAttachments,

  async analyze({ prompt = '', attachments = [], task = 'general' } = {}) {
    const normalized = normalizeAttachments(attachments);
    if (normalized.length === 0) {
      const err = new Error('At least one image or supported document is required for visual analysis.');
      err.statusCode = 400;
      throw err;
    }

    const taskPrompts = {
      error_screenshot: 'Inspect this software error screenshot, identify the root cause, and explain how to fix it.',
      diagram: 'Explain this diagram step by step, including components, relationships, and flow.',
      ui_design: 'Review this visual design for hierarchy, spacing, typography, accessibility, and concrete improvements.',
      extract: 'Extract the structured information, text, and key entities from the attached media.',
      general: 'Analyze the attached file(s) and answer the user request clearly.'
    };

    const userText = String(prompt || '').trim() || taskPrompts[task] || taskPrompts.general;
    const parts = [{ text: userText }, ...normalized.map((a) => ({ inlineData: { mimeType: a.mimeType, data: a.data } }))];

    const turn = await generateTurnFromContents([{ role: 'user', parts }], {
      systemInstruction: VISION_SYSTEM_INSTRUCTION,
      maxOutputTokens: 1024,
      temperature: 0.4,
      timeoutMs: 20000
    });

    return {
      analysis: turn.reply,
      attachmentsAnalyzed: normalized.map(({ name, mimeType, kind, sizeBytes }) => ({
        name,
        mimeType,
        kind,
        sizeBytes
      })),
      model: turn.model
    };
  }
};

module.exports = VisionEngine;
