const crypto = require('crypto');
const { getSupabaseAdmin } = require('./supabaseClient');

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

// In-memory fallback used only when Supabase is not configured (e.g., offline test mode).
const memorySessions = new Map();
const memoryMessages = new Map();
let memoryMessageSeq = 1;

function isValidUuid(value) {
  return typeof value === 'string' && UUID_REGEX.test(value.trim());
}

function deriveTitle(prompt) {
  const cleaned = String(prompt || '').replace(/\s+/g, ' ').trim();
  if (!cleaned) return 'New Conversation';
  return cleaned.length > 60 ? `${cleaned.slice(0, 57)}...` : cleaned;
}

function mapSessionRow(row) {
  if (!row) return null;
  return {
    id: row.id,
    userId: row.user_id ?? null,
    title: row.title,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
}

function mapMessageRow(row) {
  if (!row) return null;
  return {
    id: row.id,
    sessionId: row.session_id,
    userId: row.user_id ?? null,
    role: row.role,
    text: row.content,
    model: row.model ?? null,
    createdAt: row.created_at
  };
}

function throwSupabaseError(error, fallbackMessage) {
  if (!error) return;
  const err = new Error(error.message || fallbackMessage);
  err.statusCode = 500;
  throw err;
}

const ChatStore = {
  isValidUuid,

  async getSession(sessionId) {
    if (!isValidUuid(sessionId)) return null;

    const supabase = getSupabaseAdmin();
    if (supabase) {
      const { data, error } = await supabase
        .from('chat_sessions')
        .select('*')
        .eq('id', sessionId)
        .maybeSingle();
      if (error) throwSupabaseError(error, 'Failed to fetch chat session.');
      return mapSessionRow(data);
    }

    return memorySessions.get(sessionId) || null;
  },

  async createSession({ userId = null, title = 'New Conversation' } = {}) {
    const nowIso = new Date().toISOString();
    const safeTitle = String(title || 'New Conversation').trim() || 'New Conversation';

    const supabase = getSupabaseAdmin();
    if (supabase) {
      const { data, error } = await supabase
        .from('chat_sessions')
        .insert({
          user_id: userId,
          title: safeTitle,
          created_at: nowIso,
          updated_at: nowIso
        })
        .select('*')
        .single();
      if (error) throwSupabaseError(error, 'Failed to create chat session.');
      return mapSessionRow(data);
    }

    const session = {
      id: crypto.randomUUID(),
      userId,
      title: safeTitle,
      createdAt: nowIso,
      updatedAt: nowIso
    };
    memorySessions.set(session.id, session);
    memoryMessages.set(session.id, []);
    return session;
  },

  async listSessionsByUser(userId, limit = 20) {
    if (!userId) return [];
    const safeLimit = Math.min(Math.max(Number(limit) || 20, 1), 50);

    const supabase = getSupabaseAdmin();
    if (supabase) {
      const { data, error } = await supabase
        .from('chat_sessions')
        .select('*')
        .eq('user_id', userId)
        .order('updated_at', { ascending: false })
        .limit(safeLimit);
      if (error) throwSupabaseError(error, 'Failed to list chat sessions.');
      return (data || []).map(mapSessionRow);
    }

    return Array.from(memorySessions.values())
      .filter((s) => s.userId === userId)
      .sort((a, b) => new Date(b.updatedAt) - new Date(a.updatedAt))
      .slice(0, safeLimit);
  },

  async getSessionMessages(sessionId, limit = 50) {
    if (!isValidUuid(sessionId)) return [];
    const safeLimit = Math.min(Math.max(Number(limit) || 50, 1), 200);

    const supabase = getSupabaseAdmin();
    if (supabase) {
      const { data, error } = await supabase
        .from('chat_messages')
        .select('*')
        .eq('session_id', sessionId)
        .order('id', { ascending: true })
        .limit(safeLimit);
      if (error) throwSupabaseError(error, 'Failed to load chat messages.');
      return (data || []).map(mapMessageRow);
    }

    const msgs = memoryMessages.get(sessionId) || [];
    return msgs.slice(-safeLimit);
  },

  async appendExchange({ sessionId = null, userId = null, prompt, reply, model = null }) {
    let session = null;

    if (sessionId) {
      if (!isValidUuid(sessionId)) {
        const err = new Error('Invalid chat session ID.');
        err.statusCode = 400;
        throw err;
      }
      session = await this.getSession(sessionId);
      if (session && session.userId && session.userId !== userId) {
        const err = new Error('You do not have access to this chat session.');
        err.statusCode = 403;
        throw err;
      }
    }

    if (!session) {
      session = await this.createSession({
        userId,
        title: deriveTitle(prompt)
      });
    }

    const nowIso = new Date().toISOString();
    const supabase = getSupabaseAdmin();
    if (supabase) {
      const effectiveUserId = userId || session.userId || null;
      const rows = [
        {
          session_id: session.id,
          user_id: effectiveUserId,
          role: 'user',
          content: prompt,
          model: null,
          created_at: nowIso
        },
        {
          session_id: session.id,
          user_id: effectiveUserId,
          role: 'model',
          content: reply,
          model: model || null,
          created_at: nowIso
        }
      ];

      const { data: insertedMessages, error: msgError } = await supabase
        .from('chat_messages')
        .insert(rows)
        .select('*');
      if (msgError) throwSupabaseError(msgError, 'Failed to save chat messages.');

      const sessionUpdates = { updated_at: nowIso };
      if (!session.userId && userId) {
        sessionUpdates.user_id = userId;
      }

      const { data: updatedSession, error: sessError } = await supabase
        .from('chat_sessions')
        .update(sessionUpdates)
        .eq('id', session.id)
        .select('*')
        .single();
      if (sessError) throwSupabaseError(sessError, 'Failed to update chat session.');

      return {
        session: mapSessionRow(updatedSession),
        messages: (insertedMessages || []).map(mapMessageRow)
      };
    }

    const effectiveUserId = userId || session.userId || null;
    const msgs = memoryMessages.get(session.id) || [];
    const created = [
      {
        id: memoryMessageSeq++,
        sessionId: session.id,
        userId: effectiveUserId,
        role: 'user',
        text: prompt,
        model: null,
        createdAt: nowIso
      },
      {
        id: memoryMessageSeq++,
        sessionId: session.id,
        userId: effectiveUserId,
        role: 'model',
        text: reply,
        model: model || null,
        createdAt: nowIso
      }
    ];
    msgs.push(...created);
    memoryMessages.set(session.id, msgs);
    session.updatedAt = nowIso;
    if (!session.userId && userId) session.userId = userId;
    memorySessions.set(session.id, session);

    return { session, messages: created };
  },

  async deleteSession(sessionId, userId) {
    if (!isValidUuid(sessionId)) return false;
    const session = await this.getSession(sessionId);
    if (!session) return false;
    if (session.userId !== userId) {
      const err = new Error('You do not have access to delete this chat session.');
      err.statusCode = 403;
      throw err;
    }

    const supabase = getSupabaseAdmin();
    if (supabase) {
      const { error } = await supabase
        .from('chat_sessions')
        .delete()
        .eq('id', sessionId)
        .eq('user_id', userId);
      if (error) throwSupabaseError(error, 'Failed to delete chat session.');
      return true;
    }

    memorySessions.delete(sessionId);
    memoryMessages.delete(sessionId);
    return true;
  },

  async clearSessionsByUser(userId) {
    if (!userId) return 0;

    const supabase = getSupabaseAdmin();
    if (supabase) {
      const { data, error } = await supabase
        .from('chat_sessions')
        .delete()
        .eq('user_id', userId)
        .select('id');
      if (error) throwSupabaseError(error, 'Failed to clear chat history.');
      return Array.isArray(data) ? data.length : 0;
    }

    let removed = 0;
    for (const [id, session] of memorySessions.entries()) {
      if (session.userId === userId) {
        memorySessions.delete(id);
        memoryMessages.delete(id);
        removed += 1;
      }
    }
    return removed;
  },

  async searchMessagesByUser(userId, query, { excludeSessionId = null, limit = 12 } = {}) {
    if (!userId) return [];
    const safeLimit = Math.min(Math.max(Number(limit) || 12, 1), 40);
    const terms = String(query || '')
      .toLowerCase()
      .split(/\s+/)
      .map((t) => t.replace(/[^a-z0-9_-]/g, ''))
      .filter((t) => t.length >= 3);

    const supabase = getSupabaseAdmin();
    let rows = [];
    if (supabase) {
      const { data, error } = await supabase
        .from('chat_messages')
        .select('*')
        .eq('user_id', userId)
        .order('id', { ascending: false })
        .limit(120);
      if (error) throwSupabaseError(error, 'Failed to search previous conversations.');
      rows = (data || []).map(mapMessageRow);
    } else {
      for (const msgs of memoryMessages.values()) {
        for (const msg of msgs) {
          if (msg.userId === userId) rows.push(msg);
        }
      }
      rows.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
      rows = rows.slice(0, 120);
    }

    const filtered = rows.filter((m) => !excludeSessionId || m.sessionId !== excludeSessionId);
    if (terms.length === 0) {
      return filtered.slice(0, safeLimit);
    }

    return filtered
      .map((m) => {
        const lower = String(m.text || '').toLowerCase();
        const score = terms.reduce((acc, term) => acc + (lower.includes(term) ? 1 : 0), 0);
        return { message: m, score };
      })
      .filter((entry) => entry.score > 0)
      .sort((a, b) => b.score - a.score || new Date(b.message.createdAt) - new Date(a.message.createdAt))
      .slice(0, safeLimit)
      .map((entry) => entry.message);
  },

  _resetMemoryStoreForTests() {
    memorySessions.clear();
    memoryMessages.clear();
    memoryMessageSeq = 1;
  }
};

module.exports = ChatStore;
