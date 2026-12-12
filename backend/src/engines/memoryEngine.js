const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { getSupabaseAdmin } = require('../services/supabaseClient');
const ChatStore = require('../services/chatStore');
const { containsSensitiveSecret, redactSensitiveData } = require('../services/actionSystem/securityUtils');

const DATA_DIR = path.join(__dirname, '../../data');
const DATA_FILE = path.join(DATA_DIR, 'memories.json');

const VALID_CATEGORIES = new Set(['project', 'preference', 'fact', 'workflow']);
const VALID_RESPONSE_STYLES = new Set(['concise', 'balanced', 'detailed']);

const DEFAULT_PREFERENCES = {
  speechSpeed: 1.0,
  responseStyle: 'balanced',
  preferredLanguage: 'en-US',
  autoVoiceResponse: true,
  voiceInterruption: true,
  memoryEnabled: true,
  allowedProjectFolders: []
};

let writeLock = Promise.resolve();
let memoryOnlyMode = false;
let memoryDb = createEmptyDb();

function createEmptyDb() {
  return {
    preferences: {},
    memories: []
  };
}

function readDb() {
  if (memoryOnlyMode) return memoryDb;
  if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
  if (!fs.existsSync(DATA_FILE)) {
    const initial = createEmptyDb();
    fs.writeFileSync(DATA_FILE, JSON.stringify(initial, null, 2), 'utf8');
    return initial;
  }
  try {
    const raw = fs.readFileSync(DATA_FILE, 'utf8');
    const parsed = JSON.parse(raw);
    return {
      ...createEmptyDb(),
      ...(parsed && typeof parsed === 'object' ? parsed : {})
    };
  } catch {
    return createEmptyDb();
  }
}

function writeDb(db) {
  if (memoryOnlyMode) {
    memoryDb = db;
    return;
  }
  if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
  const tmpFile = `${DATA_FILE}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmpFile, JSON.stringify(db, null, 2), 'utf8');
  fs.renameSync(tmpFile, DATA_FILE);
}

function withWriteLock(fn) {
  const next = writeLock.then(() => fn());
  writeLock = next.catch(() => {});
  return next;
}

function isMissingTableError(error) {
  if (!error) return false;
  const msg = String(error.message || '').toLowerCase();
  return error.code === 'PGRST205' || error.code === '42P01' || msg.includes('unknown table');
}

function throwSupabaseError(error, fallbackMessage) {
  if (!error) return;
  const err = new Error(error.message || fallbackMessage);
  err.statusCode = 500;
  throw err;
}

function normalizePreferences(userId, raw = {}) {
  const speedNum = Number(raw.speechSpeed ?? raw.speech_speed ?? DEFAULT_PREFERENCES.speechSpeed);
  const clampedSpeed = Number.isFinite(speedNum) ? Math.min(Math.max(speedNum, 0.7), 1.6) : 1.0;
  const style = String(raw.responseStyle ?? raw.response_style ?? DEFAULT_PREFERENCES.responseStyle).toLowerCase();
  const rawFolders = raw.allowedProjectFolders ?? raw.allowed_project_folders;

  return {
    userId,
    speechSpeed: Math.round(clampedSpeed * 10) / 10,
    responseStyle: VALID_RESPONSE_STYLES.has(style) ? style : DEFAULT_PREFERENCES.responseStyle,
    preferredLanguage: String(raw.preferredLanguage ?? raw.preferred_language ?? DEFAULT_PREFERENCES.preferredLanguage).trim() || 'en-US',
    autoVoiceResponse:
      raw.autoVoiceResponse !== undefined
        ? Boolean(raw.autoVoiceResponse)
        : raw.auto_voice_response !== undefined
        ? Boolean(raw.auto_voice_response)
        : DEFAULT_PREFERENCES.autoVoiceResponse,
    voiceInterruption:
      raw.voiceInterruption !== undefined
        ? Boolean(raw.voiceInterruption)
        : raw.voice_interruption !== undefined
        ? Boolean(raw.voice_interruption)
        : DEFAULT_PREFERENCES.voiceInterruption,
    memoryEnabled:
      raw.memoryEnabled !== undefined
        ? Boolean(raw.memoryEnabled)
        : raw.memory_enabled !== undefined
        ? Boolean(raw.memory_enabled)
        : DEFAULT_PREFERENCES.memoryEnabled,
    allowedProjectFolders: Array.isArray(rawFolders)
      ? rawFolders.filter((f) => typeof f === 'string' && f.trim()).slice(0, 12)
      : [],
    updatedAt: raw.updatedAt ?? raw.updated_at ?? new Date().toISOString()
  };
}

function mapMemoryRow(row) {
  if (!row) return null;
  return {
    id: row.id,
    userId: row.user_id ?? row.userId,
    category: row.category || 'fact',
    title: row.title,
    content: row.content,
    tags: Array.isArray(row.tags) ? row.tags : [],
    sourceSessionId: row.source_session_id ?? row.sourceSessionId ?? null,
    approved: row.approved !== undefined ? Boolean(row.approved) : true,
    createdAt: row.created_at ?? row.createdAt,
    updatedAt: row.updated_at ?? row.updatedAt
  };
}

function sanitizeTags(tags) {
  if (!Array.isArray(tags)) return [];
  return tags
    .map((t) => String(t || '').trim().toLowerCase())
    .filter(Boolean)
    .slice(0, 8);
}

/**
 * Persistent Memory & Personalization Engine backed by Supabase with local JSON fallback.
 */
const MemoryEngine = {
  DEFAULT_PREFERENCES,

  async getPreferences(userId) {
    if (!userId) {
      return { ...DEFAULT_PREFERENCES };
    }

    const supabase = getSupabaseAdmin();
    if (supabase) {
      const { data, error } = await supabase
        .from('user_preferences')
        .select('*')
        .eq('user_id', userId)
        .maybeSingle();
      if (!isMissingTableError(error)) {
        if (error) throwSupabaseError(error, 'Failed to fetch user preferences.');
        if (data) return normalizePreferences(userId, data);

        const defaults = normalizePreferences(userId, DEFAULT_PREFERENCES);
        const { data: inserted, error: insertErr } = await supabase
          .from('user_preferences')
          .insert({
            user_id: userId,
            speech_speed: defaults.speechSpeed,
            response_style: defaults.responseStyle,
            preferred_language: defaults.preferredLanguage,
            auto_voice_response: defaults.autoVoiceResponse,
            voice_interruption: defaults.voiceInterruption,
            memory_enabled: defaults.memoryEnabled,
            allowed_project_folders: defaults.allowedProjectFolders,
            updated_at: defaults.updatedAt
          })
          .select('*')
          .single();
        if (!isMissingTableError(insertErr)) {
          if (insertErr) throwSupabaseError(insertErr, 'Failed to initialize user preferences.');
          return normalizePreferences(userId, inserted);
        }
      }
    }

    return withWriteLock(() => {
      const db = readDb();
      if (!db.preferences[userId]) {
        db.preferences[userId] = normalizePreferences(userId, DEFAULT_PREFERENCES);
        writeDb(db);
      }
      return normalizePreferences(userId, db.preferences[userId]);
    });
  },

  async updatePreferences(userId, patch = {}) {
    if (!userId) {
      const err = new Error('Authentication required to update preferences.');
      err.statusCode = 401;
      throw err;
    }

    const current = await this.getPreferences(userId);
    const merged = normalizePreferences(userId, {
      ...current,
      ...patch,
      updatedAt: new Date().toISOString()
    });

    const supabase = getSupabaseAdmin();
    if (supabase) {
      const { data, error } = await supabase
        .from('user_preferences')
        .upsert({
          user_id: userId,
          speech_speed: merged.speechSpeed,
          response_style: merged.responseStyle,
          preferred_language: merged.preferredLanguage,
          auto_voice_response: merged.autoVoiceResponse,
          voice_interruption: merged.voiceInterruption,
          memory_enabled: merged.memoryEnabled,
          allowed_project_folders: merged.allowedProjectFolders,
          updated_at: merged.updatedAt
        })
        .select('*')
        .single();
      if (error) throwSupabaseError(error, 'Failed to update user preferences.');
      return normalizePreferences(userId, data);
    }

    return withWriteLock(() => {
      const db = readDb();
      db.preferences[userId] = merged;
      writeDb(db);
      return merged;
    });
  },

  async listMemories(userId, { category = null, query = null, limit = 50 } = {}) {
    if (!userId) return [];
    const safeLimit = Math.min(Math.max(Number(limit) || 50, 1), 100);
    const catFilter = category && VALID_CATEGORIES.has(category) ? category : null;

    const supabase = getSupabaseAdmin();
    let rows = null;
    if (supabase) {
      let builder = supabase
        .from('user_memories')
        .select('*')
        .eq('user_id', userId)
        .order('updated_at', { ascending: false })
        .limit(safeLimit);
      if (catFilter) {
        builder = builder.eq('category', catFilter);
      }
      const { data, error } = await builder;
      if (!isMissingTableError(error)) {
        if (error) throwSupabaseError(error, 'Failed to load memories.');
        rows = (data || []).map(mapMemoryRow);
      }
    }
    if (!rows) {
      const db = readDb();
      rows = db.memories
        .filter((m) => m.userId === userId && (!catFilter || m.category === catFilter))
        .sort((a, b) => new Date(b.updatedAt) - new Date(a.updatedAt))
        .slice(0, safeLimit);
    }

    if (query) {
      const q = String(query).toLowerCase().trim();
      rows = rows.filter(
        (m) =>
          String(m.title || '').toLowerCase().includes(q) ||
          String(m.content || '').toLowerCase().includes(q) ||
          (Array.isArray(m.tags) && m.tags.some((t) => t.toLowerCase().includes(q)))
      );
    }

    return rows;
  },

  async saveMemory(userId, { category = 'fact', title, content, tags = [], sourceSessionId = null, approved = true }) {
    if (!userId) {
      const err = new Error('Authentication required to store memory.');
      err.statusCode = 401;
      throw err;
    }

    const prefs = await this.getPreferences(userId);
    if (!prefs.memoryEnabled) {
      const err = new Error('Persistent memory is currently disabled in your memory preferences.');
      err.statusCode = 403;
      err.code = 'MEMORY_DISABLED';
      throw err;
    }

    const rawTitle = String(title || '').trim();
    const rawContent = String(content || '').trim();
    if (!rawTitle || !rawContent) {
      const err = new Error('Both memory title and content are required.');
      err.statusCode = 400;
      throw err;
    }

    // Security rule: never store passwords, tokens, keys, or sensitive credentials in memory.
    if (containsSensitiveSecret(`${rawTitle}\n${rawContent}`)) {
      const err = new Error(
        'Cannot store sensitive credentials, passwords, API keys, or private financial numbers in memory.'
      );
      err.statusCode = 400;
      err.code = 'SENSITIVE_MEMORY_REJECTED';
      throw err;
    }

    const safeTitle = redactSensitiveData(rawTitle).slice(0, 140);
    const safeContent = redactSensitiveData(rawContent).slice(0, 2000);
    const safeCategory = VALID_CATEGORIES.has(category) ? category : 'fact';
    const safeTags = sanitizeTags(tags);
    const validSessionId = ChatStore.isValidUuid(sourceSessionId) ? sourceSessionId : null;
    const nowIso = new Date().toISOString();

    const supabase = getSupabaseAdmin();
    if (supabase) {
      const { data, error } = await supabase
        .from('user_memories')
        .insert({
          user_id: userId,
          category: safeCategory,
          title: safeTitle,
          content: safeContent,
          tags: safeTags,
          source_session_id: validSessionId,
          approved: Boolean(approved),
          created_at: nowIso,
          updated_at: nowIso
        })
        .select('*')
        .single();
      if (error) throwSupabaseError(error, 'Failed to save memory.');
      return mapMemoryRow(data);
    }

    return withWriteLock(() => {
      const db = readDb();
      const record = {
        id: crypto.randomUUID(),
        userId,
        category: safeCategory,
        title: safeTitle,
        content: safeContent,
        tags: safeTags,
        sourceSessionId: validSessionId,
        approved: Boolean(approved),
        createdAt: nowIso,
        updatedAt: nowIso
      };
      db.memories.unshift(record);
      writeDb(db);
      return record;
    });
  },

  async deleteMemory(userId, memoryId) {
    if (!userId || !memoryId) return false;

    const supabase = getSupabaseAdmin();
    if (supabase) {
      const { data, error } = await supabase
        .from('user_memories')
        .delete()
        .eq('id', memoryId)
        .eq('user_id', userId)
        .select('id');
      if (error) throwSupabaseError(error, 'Failed to delete memory.');
      return Array.isArray(data) && data.length > 0;
    }

    return withWriteLock(() => {
      const db = readDb();
      const idx = db.memories.findIndex((m) => m.id === memoryId && m.userId === userId);
      if (idx === -1) return false;
      db.memories.splice(idx, 1);
      writeDb(db);
      return true;
    });
  },

  async clearAllMemories(userId) {
    if (!userId) return 0;

    const supabase = getSupabaseAdmin();
    if (supabase) {
      const { data, error } = await supabase
        .from('user_memories')
        .delete()
        .eq('user_id', userId)
        .select('id');
      if (error) throwSupabaseError(error, 'Failed to clear memories.');
      return Array.isArray(data) ? data.length : 0;
    }

    return withWriteLock(() => {
      const db = readDb();
      const before = db.memories.length;
      db.memories = db.memories.filter((m) => m.userId !== userId);
      const removed = before - db.memories.length;
      writeDb(db);
      return removed;
    });
  },

  async clearAllConversations(userId) {
    return ChatStore.clearSessionsByUser(userId);
  },

  /**
   * Retrieves relevant stored memories and prior conversation snippets for context injection.
   */
  async retrieveRelevantContext(userId, query, { currentSessionId = null, limit = 6 } = {}) {
    if (!userId) {
      return { memories: [], pastConversations: [], ongoingProjects: [] };
    }

    const prefs = await this.getPreferences(userId);
    if (!prefs.memoryEnabled) {
      return { memories: [], pastConversations: [], ongoingProjects: [] };
    }

    const allMemories = await this.listMemories(userId, { limit: 60 });
    const terms = String(query || '')
      .toLowerCase()
      .split(/\s+/)
      .map((t) => t.replace(/[^a-z0-9_-]/g, ''))
      .filter((t) => t.length >= 3);

    const scoredMemories = allMemories
      .filter((m) => m.approved !== false)
      .map((m) => {
        const hay = `${m.title} ${m.content} ${(m.tags || []).join(' ')}`.toLowerCase();
        const matchScore = terms.reduce((acc, t) => acc + (hay.includes(t) ? 2 : 0), 0);
        const categoryBoost = m.category === 'preference' ? 1.5 : m.category === 'project' ? 1 : 0;
        return { memory: m, score: matchScore + categoryBoost };
      })
      .sort((a, b) => b.score - a.score || new Date(b.memory.updatedAt) - new Date(a.memory.updatedAt));

    const memories = scoredMemories.slice(0, limit).map((s) => s.memory);
    const ongoingProjects = allMemories.filter((m) => m.category === 'project').slice(0, 4);

    let pastConversations = [];
    if (terms.length > 0) {
      const matchedMsgs = await ChatStore.searchMessagesByUser(userId, query, {
        excludeSessionId: currentSessionId,
        limit: 4
      });
      pastConversations = matchedMsgs.map((m) => ({
        sessionId: m.sessionId,
        role: m.role,
        snippet: String(m.text || '').slice(0, 220),
        createdAt: m.createdAt
      }));
    }

    return {
      memories,
      pastConversations,
      ongoingProjects
    };
  },

  _enableMemoryOnlyForTests(enabled = true) {
    memoryOnlyMode = enabled;
    memoryDb = createEmptyDb();
  },

  _resetForTests() {
    memoryDb = createEmptyDb();
    if (!memoryOnlyMode && fs.existsSync(DATA_FILE)) {
      fs.writeFileSync(DATA_FILE, JSON.stringify(createEmptyDb(), null, 2), 'utf8');
    }
  }
};

module.exports = MemoryEngine;
