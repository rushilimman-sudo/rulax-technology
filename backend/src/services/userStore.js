const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const { getSupabaseAdmin } = require('./supabaseClient');

const DATA_DIR = path.join(__dirname, '../../data');
const DATA_FILE = path.join(DATA_DIR, 'users.json');
const BCRYPT_ROUNDS = 12;

let writeLock = Promise.resolve();

const USER_UPDATE_COLUMN_MAP = {
  name: 'name',
  email: 'email',
  passwordHash: 'password_hash',
  provider: 'provider',
  googleId: 'google_id',
  avatar: 'avatar',
  role: 'role',
  voiceId: 'voice_id',
  lastLoginAt: 'last_login_at',
  resetTokenHash: 'reset_token_hash',
  resetTokenExpiresAt: 'reset_token_expires_at'
};

function mapRowToUser(row) {
  if (!row) return null;
  return {
    id: row.id,
    name: row.name,
    email: row.email,
    passwordHash: row.password_hash,
    provider: row.provider,
    googleId: row.google_id ?? null,
    avatar: row.avatar ?? '',
    role: row.role || 'Member',
    voiceId: row.voice_id ?? null,
    createdAt: row.created_at,
    lastLoginAt: row.last_login_at ?? null,
    resetTokenHash: row.reset_token_hash ?? null,
    resetTokenExpiresAt: row.reset_token_expires_at ?? null
  };
}

function mapUpdatesToColumns(updates) {
  const mapped = {};
  for (const [key, value] of Object.entries(updates || {})) {
    const column = USER_UPDATE_COLUMN_MAP[key];
    if (!column) continue;
    mapped[column] = key === 'email' ? normalizeEmail(value) : value;
  }
  return mapped;
}

function throwSupabaseError(error, fallbackMessage) {
  if (!error) return;
  const err = new Error(error.message || fallbackMessage);
  err.statusCode = error.code === '23505' ? 409 : 500;
  if (error.code === '23505') {
    err.message = 'An account with this email already exists.';
  }
  throw err;
}

function ensureStoreInitialized() {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  if (!fs.existsSync(DATA_FILE)) {
    const seededPasswordHash = bcrypt.hashSync('Rulax2026!', BCRYPT_ROUNDS);
    const initial = {
      users: [
        {
          id: 'usr_rulax_demo',
          name: 'Alex Rivera',
          email: 'alex@rulax.tech',
          passwordHash: seededPasswordHash,
          provider: 'local',
          googleId: null,
          avatar: '',
          role: 'Enterprise Architect',
          voiceId: null,
          createdAt: new Date().toISOString(),
          lastLoginAt: null,
          resetTokenHash: null,
          resetTokenExpiresAt: null
        }
      ]
    };
    fs.writeFileSync(DATA_FILE, JSON.stringify(initial, null, 2), 'utf8');
  }
}

function readDb() {
  ensureStoreInitialized();
  const raw = fs.readFileSync(DATA_FILE, 'utf8');
  const parsed = JSON.parse(raw);
  return Array.isArray(parsed.users) ? parsed : { users: [] };
}

function writeDb(data) {
  ensureStoreInitialized();
  const tempFile = `${DATA_FILE}.tmp`;
  fs.writeFileSync(tempFile, JSON.stringify(data, null, 2), 'utf8');
  fs.renameSync(tempFile, DATA_FILE);
}

function withWriteLock(fn) {
  const next = writeLock.then(fn, fn);
  writeLock = next.catch(() => {});
  return next;
}

function normalizeEmail(email) {
  return String(email || '').trim().toLowerCase();
}

function sanitizeUser(user) {
  if (!user) return null;
  const { passwordHash, resetTokenHash, resetTokenExpiresAt, ...safe } = user;
  return {
    ...safe,
    voiceId: safe.voiceId ?? null
  };
}

function hashToken(rawToken) {
  return crypto.createHash('sha256').update(String(rawToken)).digest('hex');
}

const UserStore = {
  sanitizeUser,
  hashToken,

  async findByEmail(email) {
    const normalized = normalizeEmail(email);
    const supabase = getSupabaseAdmin();
    if (supabase) {
      const { data, error } = await supabase
        .from('users')
        .select('*')
        .eq('email', normalized)
        .maybeSingle();
      if (error) throwSupabaseError(error, 'Failed to look up user by email.');
      return mapRowToUser(data);
    }

    const db = readDb();
    return db.users.find((u) => u.email === normalized) || null;
  },

  async findById(id) {
    const supabase = getSupabaseAdmin();
    if (supabase) {
      const { data, error } = await supabase
        .from('users')
        .select('*')
        .eq('id', id)
        .maybeSingle();
      if (error) throwSupabaseError(error, 'Failed to look up user by ID.');
      return mapRowToUser(data);
    }

    const db = readDb();
    return db.users.find((u) => u.id === id) || null;
  },

  async findByResetToken(rawToken) {
    const tokenHash = hashToken(rawToken);
    const nowIso = new Date().toISOString();
    const supabase = getSupabaseAdmin();
    if (supabase) {
      const { data, error } = await supabase
        .from('users')
        .select('*')
        .eq('reset_token_hash', tokenHash)
        .gt('reset_token_expires_at', nowIso)
        .maybeSingle();
      if (error) throwSupabaseError(error, 'Failed to verify reset token.');
      return mapRowToUser(data);
    }

    const now = Date.now();
    const db = readDb();
    return (
      db.users.find(
        (u) =>
          u.resetTokenHash === tokenHash &&
          u.resetTokenExpiresAt &&
          new Date(u.resetTokenExpiresAt).getTime() > now
      ) || null
    );
  },

  async createUser({ name, email, password, provider = 'local', googleId = null, avatar = '' }) {
    const normalized = normalizeEmail(email);
    // Never store plain-text passwords; always generate a random secret for OAuth users too.
    const secretToHash = password || crypto.randomBytes(32).toString('hex');
    const passwordHash = await bcrypt.hash(secretToHash, BCRYPT_ROUNDS);
    const nowIso = new Date().toISOString();

    const supabase = getSupabaseAdmin();
    if (supabase) {
      const row = {
        id: `usr_${crypto.randomUUID()}`,
        name: String(name || normalized.split('@')[0]).trim(),
        email: normalized,
        password_hash: passwordHash,
        provider,
        google_id: googleId,
        avatar: avatar || '',
        role: 'Member',
        voice_id: null,
        created_at: nowIso,
        last_login_at: nowIso,
        reset_token_hash: null,
        reset_token_expires_at: null
      };

      const { data, error } = await supabase
        .from('users')
        .insert(row)
        .select('*')
        .single();
      if (error) throwSupabaseError(error, 'Failed to create user.');
      return sanitizeUser(mapRowToUser(data));
    }

    return withWriteLock(async () => {
      const db = readDb();
      if (db.users.some((u) => u.email === normalized)) {
        const err = new Error('An account with this email already exists.');
        err.statusCode = 409;
        throw err;
      }

      const user = {
        id: `usr_${crypto.randomUUID()}`,
        name: String(name || normalized.split('@')[0]).trim(),
        email: normalized,
        passwordHash,
        provider,
        googleId,
        avatar,
        role: 'Member',
        voiceId: null,
        createdAt: nowIso,
        lastLoginAt: nowIso,
        resetTokenHash: null,
        resetTokenExpiresAt: null
      };

      db.users.push(user);
      writeDb(db);
      return sanitizeUser(user);
    });
  },

  async verifyPassword(user, candidatePassword) {
    if (!user || !user.passwordHash || !candidatePassword) return false;
    return bcrypt.compare(String(candidatePassword), user.passwordHash);
  },

  async updateUser(id, updates) {
    const supabase = getSupabaseAdmin();
    if (supabase) {
      const columns = mapUpdatesToColumns(updates);
      if (Object.keys(columns).length === 0) {
        return sanitizeUser(await this.findById(id));
      }

      const { data, error } = await supabase
        .from('users')
        .update(columns)
        .eq('id', id)
        .select('*')
        .maybeSingle();
      if (error) throwSupabaseError(error, 'Failed to update user.');
      return sanitizeUser(mapRowToUser(data));
    }

    return withWriteLock(async () => {
      const db = readDb();
      const idx = db.users.findIndex((u) => u.id === id);
      if (idx === -1) return null;

      db.users[idx] = { ...db.users[idx], ...updates };
      writeDb(db);
      return sanitizeUser(db.users[idx]);
    });
  },

  async setPassword(id, newPassword) {
    const passwordHash = await bcrypt.hash(String(newPassword), BCRYPT_ROUNDS);
    return this.updateUser(id, {
      passwordHash,
      resetTokenHash: null,
      resetTokenExpiresAt: null
    });
  }
};

module.exports = UserStore;
