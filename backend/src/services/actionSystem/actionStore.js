const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const DATA_DIR = path.join(__dirname, '../../../data');
const DATA_FILE = path.join(DATA_DIR, 'actions.json');

let writeLock = Promise.resolve();
let memoryOnlyMode = false;

const DEFAULT_APPROVED_APPS = [
  {
    appId: 'rulax-notes',
    name: 'Rulax Notes',
    category: 'productivity',
    url: '/#workspace',
    description: 'Organize notes, folders, and structured summaries.'
  },
  {
    appId: 'rulax-docs',
    name: 'Rulax Docs',
    category: 'documents',
    url: '/#workspace',
    description: 'Draft and edit workspace documents.'
  },
  {
    appId: 'rulax-calendar',
    name: 'Rulax Calendar',
    category: 'routine',
    url: 'https://calendar.google.com',
    description: 'View and manage daily schedule.'
  },
  {
    appId: 'rulax-analytics',
    name: 'Rulax Analytics',
    category: 'workspace',
    url: '/#activity',
    description: 'Inspect assistant execution and security telemetry.'
  }
];

function createEmptyDb() {
  return {
    permissions: {},
    approvedApps: {},
    pendingActions: {},
    activityHistory: [],
    workspaceItems: [],
    securitySettings: {}
  };
}

let memoryDb = createEmptyDb();

function readDb() {
  if (memoryOnlyMode) {
    return memoryDb;
  }
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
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
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  const tmpFile = `${DATA_FILE}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmpFile, JSON.stringify(db, null, 2), 'utf8');
  fs.renameSync(tmpFile, DATA_FILE);
}

function withWriteLock(fn) {
  const next = writeLock.then(() => fn());
  writeLock = next.catch(() => {});
  return next;
}

function ensureUserApprovedApps(db, userId) {
  if (!db.approvedApps[userId]) {
    const nowIso = new Date().toISOString();
    db.approvedApps[userId] = DEFAULT_APPROVED_APPS.map((app) => ({
      ...app,
      granted: true,
      grantedAt: nowIso,
      revokedAt: null
    }));
  }
  return db.approvedApps[userId];
}

function ensureUserSecuritySettings(db, userId) {
  if (!db.securitySettings[userId]) {
    db.securitySettings[userId] = {
      requireExplicitConfirmationForSensitive: true,
      blockExternalDataSharing: false,
      sessionTimeoutMinutes: 60,
      updatedAt: new Date().toISOString()
    };
  }
  return db.securitySettings[userId];
}

const ActionStore = {
  DEFAULT_APPROVED_APPS,

  async getUserPermissions(userId) {
    const db = readDb();
    return db.permissions[userId] || {};
  },

  async setUserPermission(userId, permissionKey, { policy, reason = '' }) {
    return withWriteLock(() => {
      const db = readDb();
      if (!db.permissions[userId]) db.permissions[userId] = {};
      const nowIso = new Date().toISOString();
      const prev = db.permissions[userId][permissionKey] || {};
      db.permissions[userId][permissionKey] = {
        policy,
        reason,
        grantedAt: policy === 'granted' ? nowIso : prev.grantedAt || null,
        revokedAt: policy !== 'granted' ? nowIso : null,
        updatedAt: nowIso
      };
      writeDb(db);
      return db.permissions[userId][permissionKey];
    });
  },

  async getApprovedApps(userId) {
    return withWriteLock(() => {
      const db = readDb();
      const existed = Boolean(db.approvedApps[userId]);
      const apps = ensureUserApprovedApps(db, userId);
      if (!existed) writeDb(db);
      return apps;
    });
  },

  async setApprovedAppGrant(userId, appSpec, granted) {
    return withWriteLock(() => {
      const db = readDb();
      const apps = ensureUserApprovedApps(db, userId);
      const nowIso = new Date().toISOString();
      const normalizedId = String(appSpec.appId || appSpec.name || '')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '');

      const existing = apps.find(
        (a) => a.appId === normalizedId || a.name.toLowerCase() === String(appSpec.name || '').toLowerCase()
      );

      if (existing) {
        existing.granted = Boolean(granted);
        if (granted) {
          existing.grantedAt = nowIso;
          existing.revokedAt = null;
        } else {
          existing.revokedAt = nowIso;
        }
        if (appSpec.url) existing.url = appSpec.url;
      } else {
        apps.push({
          appId: normalizedId || `app-${crypto.randomBytes(4).toString('hex')}`,
          name: appSpec.name || normalizedId,
          category: appSpec.category || 'application',
          url: appSpec.url || '',
          description: appSpec.description || 'User-approved application',
          granted: Boolean(granted),
          grantedAt: granted ? nowIso : null,
          revokedAt: granted ? null : nowIso
        });
      }

      writeDb(db);
      return apps;
    });
  },

  async createPendingAction(record) {
    return withWriteLock(() => {
      const db = readDb();
      const id = record.id || crypto.randomUUID();
      const entry = {
        ...record,
        id,
        status: 'pending_approval',
        createdAt: record.createdAt || new Date().toISOString()
      };
      db.pendingActions[id] = entry;
      writeDb(db);
      return entry;
    });
  },

  async getPendingAction(actionId) {
    const db = readDb();
    return db.pendingActions[actionId] || null;
  },

  async listPendingActionsByUser(userId) {
    const db = readDb();
    const now = Date.now();
    let changed = false;
    const results = [];

    for (const action of Object.values(db.pendingActions)) {
      if (action.userId !== userId) continue;
      if (action.status === 'pending_approval' && action.expiresAt && new Date(action.expiresAt).getTime() <= now) {
        action.status = 'expired';
        action.resolvedAt = new Date().toISOString();
        changed = true;
        continue;
      }
      if (action.status === 'pending_approval') {
        results.push(action);
      }
    }

    if (changed) {
      await withWriteLock(() => {
        const latest = readDb();
        for (const action of Object.values(latest.pendingActions)) {
          if (
            action.userId === userId &&
            action.status === 'pending_approval' &&
            action.expiresAt &&
            new Date(action.expiresAt).getTime() <= now
          ) {
            action.status = 'expired';
            action.resolvedAt = new Date().toISOString();
          }
        }
        writeDb(latest);
      });
    }

    return results.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
  },

  async updatePendingAction(actionId, updater) {
    return withWriteLock(() => {
      const db = readDb();
      const existing = db.pendingActions[actionId];
      if (!existing) return null;
      const updated = typeof updater === 'function' ? updater({ ...existing }) : { ...existing, ...updater };
      db.pendingActions[actionId] = updated;
      writeDb(db);
      return updated;
    });
  },

  async appendActivity(entry) {
    return withWriteLock(() => {
      const db = readDb();
      const record = {
        id: crypto.randomUUID(),
        timestamp: new Date().toISOString(),
        ...entry
      };
      db.activityHistory.unshift(record);
      if (db.activityHistory.length > 500) {
        db.activityHistory = db.activityHistory.slice(0, 500);
      }
      writeDb(db);
      return record;
    });
  },

  async listActivityByUser(userId, limit = 50) {
    const db = readDb();
    const safeLimit = Math.min(Math.max(Number(limit) || 50, 1), 200);
    return db.activityHistory.filter((item) => item.userId === userId).slice(0, safeLimit);
  },

  async createWorkspaceItem(item) {
    return withWriteLock(() => {
      const db = readDb();
      const nowIso = new Date().toISOString();
      const record = {
        id: crypto.randomUUID(),
        folder: 'General',
        tags: [],
        status: 'active',
        metadata: {},
        createdAt: nowIso,
        updatedAt: nowIso,
        ...item
      };
      db.workspaceItems.unshift(record);
      writeDb(db);
      return record;
    });
  },

  async listWorkspaceItems(userId, { kind = null, folder = null, query = null } = {}) {
    const db = readDb();
    let items = db.workspaceItems.filter((item) => item.userId === userId);
    if (kind) {
      items = items.filter((item) => item.kind === kind);
    }
    if (folder) {
      items = items.filter((item) => String(item.folder || '').toLowerCase() === String(folder).toLowerCase());
    }
    if (query) {
      const q = String(query).toLowerCase();
      items = items.filter(
        (item) =>
          String(item.title || '').toLowerCase().includes(q) ||
          String(item.content || '').toLowerCase().includes(q) ||
          String(item.folder || '').toLowerCase().includes(q) ||
          (Array.isArray(item.tags) && item.tags.some((t) => String(t).toLowerCase().includes(q)))
      );
    }
    return items;
  },

  async updateWorkspaceItem(userId, itemId, updates) {
    return withWriteLock(() => {
      const db = readDb();
      const idx = db.workspaceItems.findIndex((item) => item.id === itemId && item.userId === userId);
      if (idx === -1) return null;
      db.workspaceItems[idx] = {
        ...db.workspaceItems[idx],
        ...updates,
        updatedAt: new Date().toISOString()
      };
      writeDb(db);
      return db.workspaceItems[idx];
    });
  },

  async deleteWorkspaceItem(userId, identifier) {
    return withWriteLock(() => {
      const db = readDb();
      const idx = db.workspaceItems.findIndex(
        (item) =>
          item.userId === userId &&
          (item.id === identifier || String(item.title || '').toLowerCase() === String(identifier || '').toLowerCase())
      );
      if (idx === -1) return null;
      const [removed] = db.workspaceItems.splice(idx, 1);
      writeDb(db);
      return removed;
    });
  },

  async getSecuritySettings(userId) {
    return withWriteLock(() => {
      const db = readDb();
      const existed = Boolean(db.securitySettings[userId]);
      const settings = ensureUserSecuritySettings(db, userId);
      if (!existed) writeDb(db);
      return settings;
    });
  },

  async updateSecuritySettings(userId, patch) {
    return withWriteLock(() => {
      const db = readDb();
      const current = ensureUserSecuritySettings(db, userId);
      const updated = {
        ...current,
        ...patch,
        updatedAt: new Date().toISOString()
      };
      db.securitySettings[userId] = updated;
      writeDb(db);
      return updated;
    });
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

module.exports = ActionStore;
