const env = require('../config/env');

const FISH_API_BASE = 'https://api.fish.audio';
const MODEL_CACHE_TTL_MS = 15 * 60 * 1000;
const METADATA_TIMEOUT_MS = 4000;
const TTS_TIMEOUT_MS = 20000;
const MAX_TTS_TEXT_LENGTH = 2500;

const VOICE_PRESETS = [
  {
    id: '0df921d5e269420684e4ab96f1ee576e',
    name: 'Dramatic Villain',
    description: 'A deep, powerful voice with a dramatic, authoritative presence.',
    tags: ['male', 'deep', 'authoritative', 'dramatic'],
    languages: ['en']
  },
  {
    id: '79d0bd3e4e5444b18f7b6d89b5927bf1',
    name: 'Jordan',
    description: 'A motivational speaker with a confident, calm delivery.',
    tags: ['male', 'calm', 'confident', 'motivational'],
    languages: ['en']
  },
  {
    id: '9aeeedf3016b48ddac2903336654c929',
    name: 'Female',
    description: 'Warm, natural conversational female voice.',
    tags: ['female', 'middle-aged', 'conversational'],
    languages: ['en']
  },
  {
    id: '536d3a5e000945adb7038665781a4aca',
    name: 'Ethan',
    description: 'A curious explainer with a clear, calm, professional tone.',
    tags: ['male', 'clear', 'calm', 'professional'],
    languages: ['en']
  }
];

const ALLOWED_VOICE_IDS = new Set(VOICE_PRESETS.map((voice) => voice.id));

let cachedVoices = null;
let cachedAt = 0;

function isValidVoiceId(voiceId) {
  return typeof voiceId === 'string' && ALLOWED_VOICE_IDS.has(voiceId.trim());
}

function getDefaultVoiceId() {
  return VOICE_PRESETS[0].id;
}

async function fetchPresetMetadata(preset) {
  try {
    const headers = {};
    if (env.fishAudioApiKey) {
      headers.Authorization = `Bearer ${env.fishAudioApiKey}`;
    }

    const response = await fetch(`${FISH_API_BASE}/model/${encodeURIComponent(preset.id)}`, {
      method: 'GET',
      headers,
      signal: AbortSignal.timeout(METADATA_TIMEOUT_MS)
    });

    if (!response.ok) {
      return { ...preset, sampleAudio: null, sampleText: null };
    }

    const data = await response.json().catch(() => null);
    if (!data || typeof data !== 'object') {
      return { ...preset, sampleAudio: null, sampleText: null };
    }

    const title = typeof data.title === 'string' && data.title.trim() ? data.title.trim() : preset.name;
    const rawDesc = typeof data.description === 'string' ? data.description.trim() : '';
    const description = rawDesc || preset.description;
    const tags = Array.isArray(data.tags) && data.tags.length > 0 ? data.tags.slice(0, 6) : preset.tags;
    const languages =
      Array.isArray(data.languages) && data.languages.length > 0 ? data.languages : preset.languages;
    const firstSample = Array.isArray(data.samples) ? data.samples[0] : null;

    return {
      id: preset.id,
      name: title,
      description,
      tags,
      languages,
      sampleAudio: typeof firstSample?.audio === 'string' ? firstSample.audio : null,
      sampleText: typeof firstSample?.text === 'string' ? firstSample.text : null
    };
  } catch {
    return { ...preset, sampleAudio: null, sampleText: null };
  }
}

/**
 * Returns the configured Fish Audio voice presets, enriched with live metadata when reachable.
 */
async function listVoices({ refresh = false } = {}) {
  const now = Date.now();
  if (!refresh && cachedVoices && now - cachedAt < MODEL_CACHE_TTL_MS) {
    return cachedVoices;
  }

  const voices = await Promise.all(VOICE_PRESETS.map((preset) => fetchPresetMetadata(preset)));
  cachedVoices = voices;
  cachedAt = now;
  return voices;
}

/**
 * Synthesizes MP3 speech audio from text using Fish Audio's TTS API.
 */
async function synthesizeSpeech({ text, voiceId, speed = 1.0 }) {
  const trimmedText = typeof text === 'string' ? text.trim() : '';
  if (!trimmedText) {
    const err = new Error('Text is required for speech synthesis.');
    err.statusCode = 400;
    throw err;
  }

  if (trimmedText.length > MAX_TTS_TEXT_LENGTH) {
    const err = new Error(`Text must be ${MAX_TTS_TEXT_LENGTH} characters or fewer.`);
    err.statusCode = 400;
    throw err;
  }

  const normalizedVoiceId = typeof voiceId === 'string' ? voiceId.trim() : '';
  if (!isValidVoiceId(normalizedVoiceId)) {
    const err = new Error('Invalid or unsupported voice model ID.');
    err.statusCode = 400;
    throw err;
  }

  if (!env.fishAudioApiKey) {
    const err = new Error('Fish Audio API key is not configured on the server.');
    err.statusCode = 503;
    err.code = 'TTS_NOT_CONFIGURED';
    throw err;
  }

  const parsedSpeed = Number(speed);
  const clampedSpeed = Number.isFinite(parsedSpeed)
    ? Math.min(Math.max(parsedSpeed, 0.5), 2.0)
    : 1.0;

  const response = await fetch(`${FISH_API_BASE}/v1/tts`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${env.fishAudioApiKey}`,
      'Content-Type': 'application/json',
      model: env.fishAudioModel || 's3-pro'
    },
    signal: AbortSignal.timeout(TTS_TIMEOUT_MS),
    body: JSON.stringify({
      text: trimmedText,
      reference_id: normalizedVoiceId,
      format: 'mp3',
      latency: 'balanced',
      prosody: {
        speed: clampedSpeed
      }
    })
  });

  if (!response.ok) {
    const rawDetail = await response.text().catch(() => '');
    let detailMessage = `Fish Audio TTS request failed (${response.status}).`;
    try {
      const parsed = JSON.parse(rawDetail);
      detailMessage = parsed?.message || parsed?.detail || parsed?.error || detailMessage;
    } catch {
      if (rawDetail && rawDetail.length < 300) {
        detailMessage = rawDetail;
      }
    }
    const err = new Error(detailMessage);
    err.statusCode = 502;
    err.upstreamStatus = response.status;
    throw err;
  }

  const arrayBuffer = await response.arrayBuffer();
  const audioBuffer = Buffer.from(arrayBuffer);
  if (!audioBuffer.length) {
    const err = new Error('Fish Audio returned empty audio.');
    err.statusCode = 502;
    throw err;
  }

  return {
    audioBuffer,
    contentType: response.headers.get('content-type') || 'audio/mpeg'
  };
}

function _resetCacheForTests() {
  cachedVoices = null;
  cachedAt = 0;
}

module.exports = {
  VOICE_PRESETS,
  isValidVoiceId,
  getDefaultVoiceId,
  listVoices,
  synthesizeSpeech,
  _resetCacheForTests
};
