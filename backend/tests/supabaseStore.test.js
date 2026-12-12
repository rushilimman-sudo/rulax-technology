const { describe, it, before, after, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const http = require('node:http');
const app = require('../src/app');
const env = require('../src/config/env');
const UserStore = require('../src/services/userStore');
const ChatStore = require('../src/services/chatStore');
const { _setSupabaseClientForTests } = require('../src/services/supabaseClient');

function createMockSupabaseClient() {
  const tables = {
    users: [],
    chat_sessions: [],
    chat_messages: []
  };
  let messageIdSeq = 1;

  function applyFilters(rows, filters) {
    return rows.filter((row) =>
      filters.every((f) => {
        if (f.type === 'eq') return row[f.col] === f.val;
        if (f.type === 'gt') return row[f.col] && new Date(row[f.col]) > new Date(f.val);
        return true;
      })
    );
  }

  return {
    _tables: tables,
    from(tableName) {
      const state = {
        op: 'select',
        filters: [],
        payload: null,
        orderBy: null,
        limitCount: null
      };

      const builder = {
        select() {
          return builder;
        },
        insert(payload) {
          state.op = 'insert';
          state.payload = payload;
          return builder;
        },
        update(payload) {
          state.op = 'update';
          state.payload = payload;
          return builder;
        },
        delete() {
          state.op = 'delete';
          return builder;
        },
        eq(col, val) {
          state.filters.push({ type: 'eq', col, val });
          return builder;
        },
        gt(col, val) {
          state.filters.push({ type: 'gt', col, val });
          return builder;
        },
        order(col, { ascending = true } = {}) {
          state.orderBy = { col, ascending };
          return builder;
        },
        limit(count) {
          state.limitCount = count;
          return builder;
        },
        async maybeSingle() {
          const res = await builder._exec();
          if (res.error) return res;
          return { data: Array.isArray(res.data) ? res.data[0] ?? null : res.data, error: null };
        },
        async single() {
          const res = await builder._exec();
          if (res.error) return res;
          const row = Array.isArray(res.data) ? res.data[0] ?? null : res.data;
          if (!row) return { data: null, error: { message: 'Row not found' } };
          return { data: row, error: null };
        },
        then(resolve, reject) {
          return builder._exec().then(resolve, reject);
        },
        async _exec() {
          const rows = tables[tableName];
          if (!rows) {
            return { data: null, error: { message: `Unknown table ${tableName}` } };
          }

          if (state.op === 'insert') {
            const items = Array.isArray(state.payload) ? state.payload : [state.payload];
            const inserted = [];
            for (const item of items) {
              if (tableName === 'users' && rows.some((r) => r.email === item.email)) {
                return { data: null, error: { code: '23505', message: 'duplicate key value' } };
              }
              const copy = { ...item };
              if (tableName === 'chat_sessions' && !copy.id) {
                copy.id = crypto.randomUUID();
              }
              if (tableName === 'chat_messages' && !copy.id) {
                copy.id = messageIdSeq++;
              }
              rows.push(copy);
              inserted.push(copy);
            }
            return { data: Array.isArray(state.payload) ? inserted : inserted[0], error: null };
          }

          if (state.op === 'update') {
            const matched = applyFilters(rows, state.filters);
            for (const row of matched) {
              Object.assign(row, state.payload);
            }
            return { data: matched, error: null };
          }

          if (state.op === 'delete') {
            const matchedSet = new Set(applyFilters(rows, state.filters));
            tables[tableName] = rows.filter((r) => !matchedSet.has(r));
            return { data: Array.from(matchedSet), error: null };
          }

          let result = applyFilters(rows, state.filters);
          if (state.orderBy) {
            const { col, ascending } = state.orderBy;
            result = [...result].sort((a, b) => {
              if (a[col] === b[col]) return 0;
              return (a[col] > b[col] ? 1 : -1) * (ascending ? 1 : -1);
            });
          }
          if (typeof state.limitCount === 'number') {
            result = result.slice(0, state.limitCount);
          }
          return { data: result, error: null };
        }
      };

      return builder;
    }
  };
}

describe('Supabase-backed UserStore, ChatStore & AI Chat History API', () => {
  let server;
  let baseUrl;
  const originalFetch = global.fetch;
  const originalApiKey = env.geminiApiKey;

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
    _setSupabaseClientForTests(undefined);
    ChatStore._resetMemoryStoreForTests();
    global.fetch = originalFetch;
    env.geminiApiKey = originalApiKey;
  });

  after(async () => {
    await new Promise((resolve) => server.close(resolve));
  });

  it('stores and retrieves users in Supabase mode and rejects duplicate emails with 409', async () => {
    const mockDb = createMockSupabaseClient();
    _setSupabaseClientForTests(mockDb);

    const healthRes = await originalFetch(`${baseUrl}/api/health`);
    const healthJson = await healthRes.json();
    assert.equal(healthJson.database, 'supabase');

    const created = await UserStore.createUser({
      name: 'Nova Lin',
      email: 'NOVA@Rulax.Tech',
      password: 'Password123!'
    });
    assert.equal(created.email, 'nova@rulax.tech');
    assert.equal(created.passwordHash, undefined);
    assert.equal(mockDb._tables.users.length, 1);

    const found = await UserStore.findByEmail('nova@rulax.tech');
    assert.ok(found);
    assert.equal(await UserStore.verifyPassword(found, 'Password123!'), true);

    await assert.rejects(
      () =>
        UserStore.createUser({
          name: 'Dup',
          email: 'nova@rulax.tech',
          password: 'Password123!'
        }),
      (err) => err.statusCode === 409
    );
  });

  it('persists AI chat sessions & messages for authenticated users and enforces ownership', async () => {
    const mockDb = createMockSupabaseClient();
    _setSupabaseClientForTests(mockDb);
    env.geminiApiKey = 'test_gemini_key';

    global.fetch = async (url, options = {}) => {
      if (String(url).startsWith('https://generativelanguage.googleapis.com/')) {
        return new Response(
          JSON.stringify({
            candidates: [{ content: { parts: [{ text: 'Saved to Supabase.' }] } }]
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return originalFetch(url, options);
    };

    const reg1 = await originalFetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'User One',
        email: 'one@rulax.tech',
        password: 'Password123!'
      })
    });
    const reg1Json = await reg1.json();
    assert.equal(reg1.status, 201);

    const reg2 = await originalFetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'User Two',
        email: 'two@rulax.tech',
        password: 'Password123!'
      })
    });
    const reg2Json = await reg2.json();
    assert.equal(reg2.status, 201);

    const chatRes = await originalFetch(`${baseUrl}/api/ai/chat`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${reg1Json.token}`
      },
      body: JSON.stringify({ prompt: 'Remember this architecture note' })
    });
    const chatJson = await chatRes.json();
    assert.equal(chatRes.status, 200);
    assert.ok(chatJson.sessionId);
    assert.equal(mockDb._tables.chat_sessions.length, 1);
    assert.equal(mockDb._tables.chat_messages.length, 2);

    const listRes = await originalFetch(`${baseUrl}/api/ai/sessions`, {
      headers: { Authorization: `Bearer ${reg1Json.token}` }
    });
    const listJson = await listRes.json();
    assert.equal(listRes.status, 200);
    assert.equal(listJson.sessions.length, 1);
    assert.equal(listJson.sessions[0].id, chatJson.sessionId);

    // User Two cannot read or delete User One's session
    const forbiddenGet = await originalFetch(
      `${baseUrl}/api/ai/sessions/${chatJson.sessionId}/messages`,
      { headers: { Authorization: `Bearer ${reg2Json.token}` } }
    );
    assert.equal(forbiddenGet.status, 403);

    const forbiddenDelete = await originalFetch(
      `${baseUrl}/api/ai/sessions/${chatJson.sessionId}`,
      {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${reg2Json.token}` }
      }
    );
    assert.equal(forbiddenDelete.status, 403);

    // User One can read and delete their own session
    const ownMessages = await originalFetch(
      `${baseUrl}/api/ai/sessions/${chatJson.sessionId}/messages`,
      { headers: { Authorization: `Bearer ${reg1Json.token}` } }
    );
    const ownMessagesJson = await ownMessages.json();
    assert.equal(ownMessages.status, 200);
    assert.equal(ownMessagesJson.messages.length, 2);

    const ownDelete = await originalFetch(
      `${baseUrl}/api/ai/sessions/${chatJson.sessionId}`,
      {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${reg1Json.token}` }
      }
    );
    assert.equal(ownDelete.status, 200);
    assert.equal(mockDb._tables.chat_sessions.length, 0);

    // Voice preference updates persist to Supabase users.voice_id
    const voiceRes = await originalFetch(`${baseUrl}/api/auth/voice`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${reg1Json.token}`
      },
      body: JSON.stringify({ voiceId: '0df921d5e269420684e4ab96f1ee576e' })
    });
    const voiceJson = await voiceRes.json();
    assert.equal(voiceRes.status, 200);
    assert.equal(voiceJson.user.voiceId, '0df921d5e269420684e4ab96f1ee576e');
    assert.equal(mockDb._tables.users[0].voice_id, '0df921d5e269420684e4ab96f1ee576e');
  });
});
