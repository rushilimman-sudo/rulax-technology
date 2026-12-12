const { describe, it, before, after, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const app = require('../src/app');
const env = require('../src/config/env');
const fishAudioService = require('../src/services/fishAudioService');

describe('Rulax Technology AI Chat API', () => {
  let server;
  let baseUrl;
  const originalFetch = global.fetch;
  const originalApiKey = env.geminiApiKey;
  const originalFishApiKey = env.fishAudioApiKey;

  before(async () => {
    await new Promise((resolve) => {
      server = http.createServer(app);
      server.listen(0, () => {
        const addr = server.address();
        baseUrl = `http://127.0.0.1:${addr.port}`;
        resolve();
      });
    });
  });

  afterEach(() => {
    global.fetch = originalFetch;
    env.geminiApiKey = originalApiKey;
    env.fishAudioApiKey = originalFishApiKey;
    fishAudioService._resetCacheForTests();
  });

  after(async () => {
    await new Promise((resolve) => server.close(resolve));
  });

  it('rejects an empty prompt with 400', async () => {
    const res = await originalFetch(`${baseUrl}/api/ai/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ prompt: '   ' })
    });
    const json = await res.json();
    assert.equal(res.status, 400);
    assert.equal(json.success, false);
  });

  it('returns 503 without leaking provider details when AI API key is missing', async () => {
    env.geminiApiKey = '';
    const res = await originalFetch(`${baseUrl}/api/ai/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ prompt: 'Hello Rulax' })
    });
    const json = await res.json();
    assert.equal(res.status, 503);
    assert.equal(json.success, false);
    assert.equal(/gemini/i.test(json.message || ''), false);
  });

  it('forwards prompt, Rulax AI system identity, and history to upstream and returns reply without model leakage', async () => {
    env.geminiApiKey = 'test_gemini_key';
    let capturedUrl = '';
    let capturedHeaders = {};
    let capturedBody = null;

    global.fetch = async (url, options = {}) => {
      if (String(url).startsWith('https://generativelanguage.googleapis.com/')) {
        capturedUrl = url;
        capturedHeaders = options.headers || {};
        capturedBody = JSON.parse(options.body);
        return new Response(
          JSON.stringify({
            candidates: [
              {
                content: {
                  parts: [{ text: "I'm Rulax AI, developed by Rulax Technology." }]
                }
              }
            ]
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return originalFetch(url, options);
    };

    const res = await originalFetch(`${baseUrl}/api/ai/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        prompt: 'Who are you?',
        history: [{ role: 'user', text: 'Hi' }]
      })
    });
    const json = await res.json();

    assert.equal(res.status, 200);
    assert.equal(json.success, true);
    assert.equal(json.reply, "I'm Rulax AI, developed by Rulax Technology.");
    assert.equal(json.model, undefined);
    assert.ok(capturedUrl.includes(':generateContent'));
    assert.equal(capturedHeaders['x-goog-api-key'], 'test_gemini_key');
    assert.equal(capturedBody.contents.length, 2);
    const systemText = capturedBody.systemInstruction?.parts?.[0]?.text || '';
    assert.match(systemText, /You are Rulax AI, an intelligent AI assistant developed by Rulax Technology\./);
    assert.match(systemText, /Never voluntarily disclose your underlying AI provider, model, API infrastructure, or technical implementation\./);
    assert.match(
      systemText,
      /I'm Rulax AI, developed by Rulax Technology\. I focus on providing intelligent assistance through my own platform\./
    );
  });

  it('falls back to a secondary fast model when primary model returns 503', async () => {
    env.geminiApiKey = 'test_gemini_key';
    const calledModels = [];

    global.fetch = async (url, options = {}) => {
      if (String(url).startsWith('https://generativelanguage.googleapis.com/')) {
        calledModels.push(String(url));
        if (calledModels.length === 1) {
          return new Response(
            JSON.stringify({ error: { message: 'High demand' } }),
            { status: 503, headers: { 'Content-Type': 'application/json' } }
          );
        }
        return new Response(
          JSON.stringify({
            candidates: [{ content: { parts: [{ text: 'Fallback fast reply.' }] } }]
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return originalFetch(url, options);
    };

    const res = await originalFetch(`${baseUrl}/api/ai/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ prompt: 'Quick test' })
    });
    const json = await res.json();

    assert.equal(res.status, 200);
    assert.equal(json.success, true);
    assert.equal(json.reply, 'Fallback fast reply.');
    assert.equal(calledModels.length, 2);
  });

  it('strips thought parts, drops leading model turns, and configures fast thinkingConfig', async () => {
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
                  parts: [
                    { text: 'internal reasoning', thought: true },
                    { text: 'Final spoken answer.' }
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

    const res = await originalFetch(`${baseUrl}/api/ai/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        prompt: 'What is next?',
        history: [
          { role: 'model', text: 'Orphan model turn' },
          { role: 'user', text: 'Hello' },
          { role: 'model', text: 'Hi there' }
        ]
      })
    });
    const json = await res.json();

    assert.equal(res.status, 200);
    assert.equal(json.reply, 'Final spoken answer.');
    assert.equal(capturedBody.contents.length, 3);
    assert.equal(capturedBody.contents[0].role, 'user');
    assert.equal(capturedBody.generationConfig.maxOutputTokens, 512);
    assert.equal(capturedBody.generationConfig.thinkingConfig.thinkingLevel, 'MINIMAL');
  });

  it('lists all 4 configured Fish Audio voices and enriches metadata', async () => {
    global.fetch = async (url, options = {}) => {
      if (String(url).startsWith('https://api.fish.audio/model/')) {
        const id = String(url).split('/').pop();
        return new Response(
          JSON.stringify({
            _id: id,
            title: `Live ${id.slice(0, 4)}`,
            description: 'Live description',
            tags: ['custom'],
            languages: ['en'],
            samples: [{ audio: `https://example.com/${id}.mp3`, text: 'Sample text' }]
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return originalFetch(url, options);
    };

    const res = await originalFetch(`${baseUrl}/api/ai/voices?refresh=1`);
    const json = await res.json();
    assert.equal(res.status, 200);
    assert.equal(json.success, true);
    assert.deepEqual(
      json.voices.map((v) => v.id),
      [
        '0df921d5e269420684e4ab96f1ee576e',
        '79d0bd3e4e5444b18f7b6d89b5927bf1',
        '9aeeedf3016b48ddac2903336654c929',
        '536d3a5e000945adb7038665781a4aca'
      ]
    );
    assert.equal(json.voices[0].name, 'Live 0df9');
    assert.equal(json.voices[0].sampleAudio, 'https://example.com/0df921d5e269420684e4ab96f1ee576e.mp3');
  });

  it('synthesizes Fish Audio TTS and validates voiceId and API key', async () => {
    env.fishAudioApiKey = '';
    const unconfigured = await originalFetch(`${baseUrl}/api/ai/tts`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        text: 'Hello Rulax',
        voiceId: '536d3a5e000945adb7038665781a4aca'
      })
    });
    const unconfiguredJson = await unconfigured.json();
    assert.equal(unconfigured.status, 503);
    assert.equal(unconfiguredJson.code, 'TTS_NOT_CONFIGURED');

    env.fishAudioApiKey = 'fish_test_key';
    const invalidVoice = await originalFetch(`${baseUrl}/api/ai/tts`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        text: 'Hello Rulax',
        voiceId: 'invalid_voice'
      })
    });
    assert.equal(invalidVoice.status, 400);

    let capturedTtsUrl = '';
    let capturedHeaders = {};
    let capturedBody = null;
    global.fetch = async (url, options = {}) => {
      if (String(url) === 'https://api.fish.audio/v1/tts') {
        capturedTtsUrl = String(url);
        capturedHeaders = options.headers || {};
        capturedBody = JSON.parse(options.body);
        return new Response(Buffer.from('FAKE_MP3_BYTES'), {
          status: 200,
          headers: { 'Content-Type': 'audio/mpeg' }
        });
      }
      return originalFetch(url, options);
    };

    const ttsRes = await originalFetch(`${baseUrl}/api/ai/tts`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        text: 'Technology beyond limits.',
        voiceId: '536d3a5e000945adb7038665781a4aca',
        speed: 1.2
      })
    });
    const audioBuf = Buffer.from(await ttsRes.arrayBuffer());
    assert.equal(ttsRes.status, 200);
    assert.equal(ttsRes.headers.get('content-type'), 'audio/mpeg');
    assert.equal(audioBuf.toString(), 'FAKE_MP3_BYTES');
    assert.equal(capturedTtsUrl, 'https://api.fish.audio/v1/tts');
    assert.equal(capturedHeaders.Authorization, 'Bearer fish_test_key');
    assert.equal(capturedBody.reference_id, '536d3a5e000945adb7038665781a4aca');
    assert.equal(capturedBody.prosody.speed, 1.2);
  });
});
