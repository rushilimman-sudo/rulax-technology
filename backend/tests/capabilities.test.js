const { describe, it, before, after, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const crypto = require('node:crypto');

const app = require('../src/app');
const env = require('../src/config/env');
const MemoryEngine = require('../src/engines/memoryEngine');
const IntegrationEngine = require('../src/engines/integrationEngine');
const ComputerEngine = require('../src/engines/computerEngine');
const CodingEngine = require('../src/engines/codingEngine');
const WebResearchEngine = require('../src/engines/webResearchEngine');
const VisionEngine = require('../src/engines/visionEngine');
const ReasoningEngine = require('../src/engines/reasoningEngine');
const { _setSupabaseClientForTests } = require('../src/services/supabaseClient');

describe('Rulax AI Complete Capability Engines', () => {
  let server;
  let baseUrl;
  let tempProjectDir;
  const originalFetch = global.fetch;
  const originalGeminiKey = env.geminiApiKey;

  async function registerUser(email, name = 'Capability User') {
    const res = await originalFetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, email, password: 'Password123!' })
    });
    const json = await res.json();
    assert.equal(res.status, 201);
    return json;
  }

  before(async () => {
    MemoryEngine._enableMemoryOnlyForTests(true);
    IntegrationEngine._enableMemoryOnlyForTests(true);
    tempProjectDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rulax-proj-'));
    fs.writeFileSync(
      path.join(tempProjectDir, 'package.json'),
      JSON.stringify({ name: 'sample-app', version: '1.0.0' }),
      'utf8'
    );
    fs.writeFileSync(path.join(tempProjectDir, 'index.js'), 'console.log("Rulax");\n', 'utf8');
    fs.writeFileSync(path.join(tempProjectDir, '.env'), 'SECRET_KEY=super_secret_value\n', 'utf8');

    await new Promise((resolve) => {
      server = http.createServer(app);
      server.listen(0, () => {
        const addr = server.address();
        baseUrl = `http://127.0.0.1:${addr.port}`;
        resolve();
      });
    });
  });

  beforeEach(() => {
    MemoryEngine._resetForTests();
    IntegrationEngine._resetForTests();
  });

  afterEach(() => {
    global.fetch = originalFetch;
    env.geminiApiKey = originalGeminiKey;
    _setSupabaseClientForTests(undefined);
  });

  after(async () => {
    MemoryEngine._enableMemoryOnlyForTests(false);
    IntegrationEngine._enableMemoryOnlyForTests(false);
    fs.rmSync(tempProjectDir, { recursive: true, force: true });
    await new Promise((resolve) => server.close(resolve));
  });

  it('persists memories & preferences, blocks sensitive secrets, retrieves cross-session context, and clears history', async () => {
    const { token, user } = await registerUser(`mem.${Date.now()}@rulax.tech`, 'Memory Tester');

    // Update personalization preferences
    const prefRes = await originalFetch(`${baseUrl}/api/memory/preferences`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`
      },
      body: JSON.stringify({
        speechSpeed: 1.2,
        responseStyle: 'detailed',
        preferredLanguage: 'es-ES',
        voiceInterruption: true
      })
    });
    const prefJson = await prefRes.json();
    assert.equal(prefRes.status, 200);
    assert.equal(prefJson.preferences.speechSpeed, 1.2);
    assert.equal(prefJson.preferences.responseStyle, 'detailed');
    assert.equal(prefJson.preferences.preferredLanguage, 'es-ES');

    // Save valid ongoing project memory
    const saveRes = await originalFetch(`${baseUrl}/api/memory`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`
      },
      body: JSON.stringify({
        category: 'project',
        title: 'Rulax Quantum Portal',
        content: 'Building a React + Express portal with Supabase persistence.',
        tags: ['react', 'supabase']
      })
    });
    const saveJson = await saveRes.json();
    assert.equal(saveRes.status, 201);
    assert.equal(saveJson.memory.category, 'project');

    // Reject sensitive credential storage in memory
    const secretRes = await originalFetch(`${baseUrl}/api/memory`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`
      },
      body: JSON.stringify({
        category: 'fact',
        title: 'Database Password',
        content: 'My password is: SuperSecretPassword123'
      })
    });
    const secretJson = await secretRes.json();
    assert.equal(secretRes.status, 400);
    assert.equal(secretJson.code, 'SENSITIVE_MEMORY_REJECTED');

    // Retrieve relevant memory context for reasoning
    const ctx = await MemoryEngine.retrieveRelevantContext(user.id, 'Quantum React portal');
    assert.equal(ctx.memories.length, 1);
    assert.equal(ctx.memories[0].title, 'Rulax Quantum Portal');

    // Delete single memory & clear all memories
    const delRes = await originalFetch(`${baseUrl}/api/memory/${saveJson.memory.id}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${token}` }
    });
    assert.equal(delRes.status, 200);
    const listAfter = await (
      await originalFetch(`${baseUrl}/api/memory`, {
        headers: { Authorization: `Bearer ${token}` }
      })
    ).json();
    assert.equal(listAfter.memories.length, 0);

    // Clear all chat sessions endpoint
    const clearChatsRes = await originalFetch(`${baseUrl}/api/ai/sessions`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${token}` }
    });
    assert.equal(clearChatsRes.status, 200);
  });

  it('performs live web research via Google Search grounding and extracts verified source links', async () => {
    const { token } = await registerUser(`web.${Date.now()}@rulax.tech`, 'Research Tester');
    env.geminiApiKey = 'test_gemini_key';

    let capturedBody = null;
    global.fetch = async (url, options = {}) => {
      if (String(url).startsWith('https://generativelanguage.googleapis.com/')) {
        capturedBody = JSON.parse(options.body);
        return new Response(
          JSON.stringify({
            candidates: [
              {
                content: {
                  parts: [{ text: 'Verified Summary: Node.js 22 LTS is supported.' }]
                },
                groundingMetadata: {
                  webSearchQueries: ['Node.js 22 LTS release schedule'],
                  groundingChunks: [
                    { web: { uri: 'https://nodejs.org/en/about/previous-releases', title: 'Node.js Releases' } }
                  ]
                }
              }
            ]
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return originalFetch(url, options);
    };

    const res = await originalFetch(`${baseUrl}/api/capabilities/research`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`
      },
      body: JSON.stringify({ query: 'Current Node.js LTS release', mode: 'research' })
    });
    const json = await res.json();

    assert.equal(res.status, 200);
    assert.equal(json.verificationStatus, 'grounded_with_sources');
    assert.equal(json.sources.length, 1);
    assert.equal(json.sources[0].url, 'https://nodejs.org/en/about/previous-releases');
    assert.ok(capturedBody.tools.some((t) => Boolean(t.googleSearch)));
  });

  it('analyzes multimodal images/documents with inlineData and rejects unsupported files', async () => {
    const { token } = await registerUser(`vision.${Date.now()}@rulax.tech`, 'Vision Tester');
    env.geminiApiKey = 'test_gemini_key';

    let capturedBody = null;
    global.fetch = async (url, options = {}) => {
      if (String(url).startsWith('https://generativelanguage.googleapis.com/')) {
        capturedBody = JSON.parse(options.body);
        return new Response(
          JSON.stringify({
            candidates: [{ content: { parts: [{ text: 'The screenshot shows a TypeError in line 12.' }] } }]
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return originalFetch(url, options);
    };

    const sampleBase64 = Buffer.from('fake-png-bytes').toString('base64');
    const chatRes = await originalFetch(`${baseUrl}/api/ai/chat`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`
      },
      body: JSON.stringify({
        prompt: 'Explain this error screenshot',
        attachments: [{ name: 'error.png', mimeType: 'image/png', data: sampleBase64 }]
      })
    });
    const chatJson = await chatRes.json();

    assert.equal(chatRes.status, 200);
    assert.equal(chatJson.domain, 'coding');
    assert.equal(chatJson.attachmentsAnalyzed.length, 1);
    const lastContent = capturedBody.contents[capturedBody.contents.length - 1];
    assert.equal(lastContent.parts[1].inlineData.mimeType, 'image/png');
    assert.equal(lastContent.parts[1].inlineData.data, sampleBase64);

    assert.throws(
      () => VisionEngine.normalizeAttachments([{ name: 'bad.exe', mimeType: 'application/x-msdownload', data: 'abc' }]),
      (err) => err.statusCode === 400
    );
  });

  it('enforces explicit project folder authorization, blocks .env and traversal, and inspects project structure', async () => {
    const { token, user } = await registerUser(`code.${Date.now()}@rulax.tech`, 'Dev Tester');

    // Before authorization, reading or inspecting fails with 403
    await assert.rejects(
      () => CodingEngine.inspectProjectStructure(user.id, tempProjectDir),
      (err) => err.statusCode === 403
    );

    // Authorize temp project folder
    const authRes = await originalFetch(`${baseUrl}/api/capabilities/folders`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`
      },
      body: JSON.stringify({ folderPath: tempProjectDir })
    });
    assert.equal(authRes.status, 200);

    // Inspect project structure succeeds and omits .env
    const structure = await CodingEngine.inspectProjectStructure(user.id, tempProjectDir);
    assert.ok(structure.detectedStack.includes('Node.js / JavaScript'));
    assert.ok(structure.entries.some((e) => e.path === 'index.js'));
    assert.equal(structure.entries.some((e) => e.path === '.env'), false);

    // Reading authorized non-secret file works
    const fileData = await ComputerEngine.readAuthorizedFile(user.id, path.join(tempProjectDir, 'index.js'));
    assert.match(fileData.content, /Rulax/);

    // Reading .env inside authorized folder is strictly blocked
    await assert.rejects(
      () => ComputerEngine.readAuthorizedFile(user.id, path.join(tempProjectDir, '.env')),
      (err) => err.code === 'SENSITIVE_FILE_BLOCKED'
    );

    // Path traversal outside authorized folder is strictly blocked
    await assert.rejects(
      () => ComputerEngine.readAuthorizedFile(user.id, path.join(tempProjectDir, '..', 'outside.txt')),
      (err) => err.code === 'PATH_NOT_AUTHORIZED'
    );
  });

  it('reports unconfigured integrations honestly and adapts reasoning prompts by domain', async () => {
    const { token, user } = await registerUser(`int.${Date.now()}@rulax.tech`, 'Integration Tester');

    const statusRes = await originalFetch(`${baseUrl}/api/capabilities/status`, {
      headers: { Authorization: `Bearer ${token}` }
    });
    const statusJson = await statusRes.json();
    assert.equal(statusRes.status, 200);
    assert.equal(statusJson.engines.length, 10);

    const emailInt = statusJson.integrations.find((i) => i.key === 'email');
    assert.equal(emailInt.configured, false);
    assert.equal(emailInt.status, 'not_configured');

    const eduCtx = await ReasoningEngine.prepareTurnContext({
      prompt: 'Help me solve this quadratic equation step by step for my homework',
      user
    });
    assert.equal(eduCtx.domain, 'education');
    assert.match(eduCtx.systemInstruction, /Education Intelligence/i);
    assert.match(eduCtx.systemInstruction, /You are Rulax AI, an intelligent AI assistant developed by Rulax Technology\./);

    const bizCtx = await ReasoningEngine.prepareTurnContext({
      prompt: 'Create a business plan and market research roadmap for a SaaS launch',
      user
    });
    assert.equal(bizCtx.domain, 'business');
    assert.match(bizCtx.systemInstruction, /Business Intelligence/i);
  });

  it('injects current date context, enables Google Search grounding for guests, and falls back from March 2026 answers', async () => {
    env.geminiApiKey = 'test_gemini_key';

    const now = new Date();
    const expectedDateIso = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(
      now.getDate()
    ).padStart(2, '0')}`;

    const ctx = await ReasoningEngine.prepareTurnContext({
      prompt: 'What is the current Bitcoin price today?',
      user: null
    });
    assert.equal(ctx.needsLiveResearch, true);
    assert.ok(ctx.systemInstruction.includes(expectedDateIso));
    assert.match(ctx.systemInstruction, /March 2026/i);
    assert.match(ctx.systemInstruction, /Live Current-Data Required/i);

    // 1) Guest chat receives both functionDeclarations and googleSearch tools, and extracts grounding sources
    let capturedGuestBody = null;
    global.fetch = async (url, options = {}) => {
      if (String(url).startsWith('https://generativelanguage.googleapis.com/')) {
        capturedGuestBody = JSON.parse(options.body);
        return new Response(
          JSON.stringify({
            candidates: [
              {
                content: {
                  parts: [{ text: 'Bitcoin is currently trading at $102,400 today.' }]
                },
                groundingMetadata: {
                  webSearchQueries: [`Bitcoin price ${expectedDateIso}`],
                  groundingChunks: [
                    { web: { uri: 'https://www.coindesk.com/price/bitcoin/', title: 'CoinDesk Bitcoin' } }
                  ]
                }
              }
            ]
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return originalFetch(url, options);
    };

    const guestRes = await originalFetch(`${baseUrl}/api/ai/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ prompt: 'What is the current Bitcoin price today?' })
    });
    const guestJson = await guestRes.json();

    assert.equal(guestRes.status, 200);
    assert.ok(Array.isArray(capturedGuestBody.tools?.[0]?.functionDeclarations));
    assert.ok(capturedGuestBody.tools.some((t) => Boolean(t.googleSearch)));
    assert.equal(
      capturedGuestBody.tools[0].functionDeclarations.some((d) => d.name === 'web_research'),
      false
    );
    assert.equal(guestJson.sources.length, 1);
    assert.equal(guestJson.sources[0].url, 'https://www.coindesk.com/price/bitcoin/');

    // 2) If primary turn returns ungrounded March 2026 answer, orchestrator triggers WebResearchEngine fallback
    let callNum = 0;
    let capturedResearchBody = null;
    global.fetch = async (url, options = {}) => {
      if (String(url).startsWith('https://generativelanguage.googleapis.com/')) {
        callNum += 1;
        if (callNum === 1) {
          return new Response(
            JSON.stringify({
              candidates: [
                {
                  content: {
                    parts: [{ text: 'As of March 2026, my knowledge cutoff has no newer update.' }]
                  }
                }
              ]
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        capturedResearchBody = JSON.parse(options.body);
        return new Response(
          JSON.stringify({
            candidates: [
              {
                content: {
                  parts: [{ text: `Verified update as of ${expectedDateIso}: Latest release is live.` }]
                },
                groundingMetadata: {
                  webSearchQueries: [`latest update ${expectedDateIso}`],
                  groundingChunks: [
                    { web: { uri: 'https://example.com/current-news', title: 'Current News' } }
                  ]
                }
              }
            ]
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return originalFetch(url, options);
    };

    const fallbackRes = await originalFetch(`${baseUrl}/api/ai/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ prompt: 'What is the latest news today?' })
    });
    const fallbackJson = await fallbackRes.json();

    assert.equal(fallbackRes.status, 200);
    assert.equal(callNum, 2);
    assert.match(fallbackJson.reply, new RegExp(expectedDateIso));
    assert.equal(fallbackJson.sources.length, 1);
    assert.equal(fallbackJson.sources[0].url, 'https://example.com/current-news');
    assert.ok(capturedResearchBody.systemInstruction.parts[0].text.includes(expectedDateIso));
  });

  it('omits Google Search on normal chats and falls back cleanly when Search grounding returns 429', async () => {
    env.geminiApiKey = 'test_gemini_key';

    // 1) Normal greeting should not attach googleSearch tool
    let normalBody = null;
    global.fetch = async (url, options = {}) => {
      if (String(url).startsWith('https://generativelanguage.googleapis.com/')) {
        normalBody = JSON.parse(options.body);
        return new Response(
          JSON.stringify({
            candidates: [{ content: { parts: [{ text: 'Hello! How can I help?' }] } }]
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return originalFetch(url, options);
    };

    const normalRes = await originalFetch(`${baseUrl}/api/ai/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ prompt: 'Hello' })
    });
    const normalJson = await normalRes.json();
    assert.equal(normalRes.status, 200);
    assert.equal(normalJson.reply, 'Hello! How can I help?');
    assert.equal(normalBody.tools.some((t) => Boolean(t.googleSearch)), false);

    // 2) Live query where Search grounding returns 429 falls back to functionDeclarations-only
    let searchFallbackCalls = 0;
    global.fetch = async (url, options = {}) => {
      if (String(url).startsWith('https://generativelanguage.googleapis.com/')) {
        searchFallbackCalls += 1;
        const body = JSON.parse(options.body);
        if (body.tools?.some((t) => Boolean(t.googleSearch))) {
          return new Response(
            JSON.stringify({ error: { code: 429, status: 'RESOURCE_EXHAUSTED', message: 'Quota exceeded' } }),
            { status: 429, headers: { 'Content-Type': 'application/json' } }
          );
        }
        return new Response(
          JSON.stringify({
            candidates: [{ content: { parts: [{ text: 'Fallback answer without live search.' }] } }]
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return originalFetch(url, options);
    };

    const retryRes = await originalFetch(`${baseUrl}/api/ai/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ prompt: 'What is the latest news today?' })
    });
    const retryJson = await retryRes.json();
    assert.equal(retryRes.status, 200);
    assert.equal(retryJson.reply, 'Fallback answer without live search.');
    assert.ok(searchFallbackCalls >= 2);
  });
});
