const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const EventEmitter = require('events');
const env = require('../config/env');

const DATA_DIR = path.join(__dirname, '../../data');
const PAIRING_FILE = path.join(DATA_DIR, 'device-pairings.json');
const DEFAULT_BRIDGE_URL = process.env.RULAX_DEVICE_BRIDGE_URL || 'http://127.0.0.1:48795';

let writeLock = Promise.resolve();
let memoryOnlyMode = false;
let memoryPairings = {};

const runtimeStateByUser = new Map();
const reconnectTimers = new Map();
const events = new EventEmitter();
events.setMaxListeners(50);

function deriveStorageKey() {
  return crypto.createHash('sha256').update(`rulax-bridge-store:${env.jwtSecret}`, 'utf8').digest();
}

function encryptSecret(plainText) {
  const iv = crypto.randomBytes(12);
  const key = deriveStorageKey();
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(String(plainText), 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString('hex')}:${tag.toString('hex')}:${encrypted.toString('hex')}`;
}

function decryptSecret(payload) {
  if (!payload || typeof payload !== 'string') return '';
  const parts = payload.split(':');
  if (parts.length !== 3) return '';
  try {
    const iv = Buffer.from(parts[0], 'hex');
    const tag = Buffer.from(parts[1], 'hex');
    const encrypted = Buffer.from(parts[2], 'hex');
    const key = deriveStorageKey();
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(encrypted), decipher.final()]).toString('utf8');
  } catch {
    return '';
  }
}

function readDb() {
  if (memoryOnlyMode) return memoryPairings;
  if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
  if (!fs.existsSync(PAIRING_FILE)) {
    fs.writeFileSync(PAIRING_FILE, JSON.stringify({ pairings: {} }, null, 2), 'utf8');
    return { pairings: {} };
  }
  try {
    const raw = fs.readFileSync(PAIRING_FILE, 'utf8');
    const parsed = JSON.parse(raw);
    return parsed && parsed.pairings ? parsed : { pairings: {} };
  } catch {
    return { pairings: {} };
  }
}

function writeDb(db) {
  if (memoryOnlyMode) {
    memoryPairings = db;
    return;
  }
  if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
  const tmp = `${PAIRING_FILE}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(db, null, 2), { encoding: 'utf8', mode: 0o600 });
  fs.renameSync(tmp, PAIRING_FILE);
}

function withWriteLock(fn) {
  const next = writeLock.then(() => fn());
  writeLock = next.catch(() => {});
  return next;
}

function validateLoopbackBridgeUrl(rawUrl) {
  const input = String(rawUrl || DEFAULT_BRIDGE_URL).trim();
  let parsed;
  try {
    parsed = new URL(input);
  } catch {
    const err = new Error('Invalid Device Bridge URL.');
    err.statusCode = 400;
    throw err;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    const err = new Error('Device Bridge URL must use HTTP or HTTPS on localhost.');
    err.statusCode = 400;
    throw err;
  }
  const host = parsed.hostname.toLowerCase();
  if (host !== '127.0.0.1' && host !== 'localhost') {
    const err = new Error('Security policy: Device Bridge must run locally on 127.0.0.1 or localhost.');
    err.statusCode = 403;
    throw err;
  }
  return parsed.origin;
}

function getPairingRecord(userId) {
  if (!userId) return null;
  const db = readDb();
  return db.pairings[userId] || null;
}

function updateRuntimeState(userId, patch) {
  const prev = runtimeStateByUser.get(userId) || {
    state: 'unpaired',
    connected: false,
    retryAttempt: 0,
    lastSeenAt: null,
    lastError: '',
    nextRetryAt: null
  };
  const next = { ...prev, ...patch };
  runtimeStateByUser.set(userId, next);
  events.emit(`status:${userId}`, next);
  return next;
}

function clearReconnectTimer(userId) {
  const existing = reconnectTimers.get(userId);
  if (existing) {
    clearTimeout(existing);
    reconnectTimers.delete(userId);
  }
}

function scheduleReconnect(userId) {
  if (reconnectTimers.has(userId)) return;
  const record = getPairingRecord(userId);
  if (!record) return;

  const current = runtimeStateByUser.get(userId) || { retryAttempt: 0 };
  const attempt = Math.min((current.retryAttempt || 0) + 1, 6);
  const delayMs = Math.min(1500 * (2 ** (attempt - 1)), 15000);
  const nextRetryAt = new Date(Date.now() + delayMs).toISOString();

  updateRuntimeState(userId, {
    state: 'reconnecting',
    connected: false,
    retryAttempt: attempt,
    nextRetryAt
  });

  const timer = setTimeout(async () => {
    reconnectTimers.delete(userId);
    const status = await DeviceBridgeClient.probeConnection(userId).catch(() => null);
    if (status && !status.connected && status.paired && status.state !== 'auth_error') {
      scheduleReconnect(userId);
    }
  }, delayMs);
  if (typeof timer.unref === 'function') timer.unref();
  reconnectTimers.set(userId, timer);
}

function signRequest({ method, reqPath, rawBody, deviceId, deviceToken, hmacKey }) {
  const timestamp = String(Date.now());
  const nonce = crypto.randomBytes(16).toString('hex');
  const payload = `${String(method).toUpperCase()}\n${reqPath}\n${timestamp}\n${nonce}\n${rawBody || ''}`;
  const signature = crypto.createHmac('sha256', hmacKey).update(payload, 'utf8').digest('hex');

  return {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${deviceToken}`,
    'X-Rulax-Device-Id': deviceId,
    'X-Rulax-Timestamp': timestamp,
    'X-Rulax-Nonce': nonce,
    'X-Rulax-Signature': signature
  };
}

async function signedFetch(userId, method, reqPath, bodyObj = null, timeoutMs = 8000) {
  const record = getPairingRecord(userId);
  if (!record) {
    return { ok: false, status: 401, code: 'NOT_PAIRED', error: 'No Windows device is paired with your account yet.' };
  }

  const deviceToken = decryptSecret(record.deviceTokenEnc);
  const hmacKey = decryptSecret(record.hmacKeyEnc);
  if (!deviceToken || !hmacKey) {
    return {
      ok: false,
      status: 401,
      code: 'CREDENTIALS_UNAVAILABLE',
      error: 'Stored pairing credentials could not be decrypted. Please re-pair your device.'
    };
  }

  const rawBody = bodyObj !== null ? JSON.stringify(bodyObj) : '';
  const headers = signRequest({
    method,
    reqPath,
    rawBody,
    deviceId: record.deviceId,
    deviceToken,
    hmacKey
  });

  try {
    const res = await fetch(`${record.bridgeUrl}${reqPath}`, {
      method,
      headers,
      ...(method === 'POST' ? { body: rawBody } : {}),
      signal: AbortSignal.timeout(timeoutMs)
    });
    const json = await res.json().catch(() => ({}));
    if (res.status === 401) {
      updateRuntimeState(userId, {
        state: 'auth_error',
        connected: false,
        lastError: json.error || 'Bridge rejected pairing credentials.'
      });
      return {
        ok: false,
        status: 401,
        code: json.code || 'BRIDGE_AUTH_FAILED',
        error: json.error || 'Rulax Device Bridge rejected pairing credentials. Please re-pair.'
      };
    }

    clearReconnectTimer(userId);
    updateRuntimeState(userId, {
      state: 'connected',
      connected: true,
      retryAttempt: 0,
      lastSeenAt: new Date().toISOString(),
      lastError: '',
      nextRetryAt: null
    });

    return { ok: res.ok, status: res.status, ...json };
  } catch (err) {
    const msg =
      err?.name === 'TimeoutError'
        ? 'Rulax Device Bridge timed out.'
        : 'Rulax Device Bridge is unreachable on this Windows computer.';
    updateRuntimeState(userId, {
      state: 'disconnected',
      connected: false,
      lastError: msg
    });
    scheduleReconnect(userId);
    return {
      ok: false,
      status: 503,
      code: 'DEVICE_DISCONNECTED',
      error: msg
    };
  }
}

const DeviceBridgeClient = {
  DEFAULT_BRIDGE_URL,

  async checkLocalHealth(bridgeUrl = DEFAULT_BRIDGE_URL) {
    const cleanUrl = validateLoopbackBridgeUrl(bridgeUrl);
    try {
      const res = await fetch(`${cleanUrl}/bridge/health`, {
        signal: AbortSignal.timeout(1800)
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json?.ok) {
        return { reachable: false };
      }
      return {
        reachable: true,
        bridgeUrl: cleanUrl,
        deviceId: json.deviceId,
        deviceName: json.deviceName,
        platform: json.platform,
        osRelease: json.osRelease,
        pairedOnBridge: Boolean(json.paired),
        supportedActions: json.supportedActions || []
      };
    } catch {
      return { reachable: false };
    }
  },

  async pairDevice(userId, { pairingCode, bridgeUrl = DEFAULT_BRIDGE_URL } = {}) {
    if (!userId) {
      const err = new Error('Authentication required to pair a device.');
      err.statusCode = 401;
      throw err;
    }
    const cleanCode = String(pairingCode || '').trim().toUpperCase();
    if (!cleanCode) {
      const err = new Error('Pairing code from Rulax Device Bridge is required.');
      err.statusCode = 400;
      throw err;
    }

    const cleanUrl = validateLoopbackBridgeUrl(bridgeUrl);
    let pairRes;
    try {
      pairRes = await fetch(`${cleanUrl}/bridge/pair`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: AbortSignal.timeout(5000),
        body: JSON.stringify({
          pairingCode: cleanCode,
          userId,
          clientOrigin: env.clientUrl
        })
      });
    } catch {
      const err = new Error('Rulax Device Bridge is not running locally. Start Rulax Device Bridge first.');
      err.statusCode = 503;
      throw err;
    }

    const payload = await pairRes.json().catch(() => ({}));
    if (!pairRes.ok || !payload?.ok || !payload.deviceToken || !payload.hmacKey) {
      const err = new Error(payload?.error || 'Device pairing failed. Check your pairing code.');
      err.statusCode = pairRes.status >= 400 ? pairRes.status : 400;
      throw err;
    }

    const record = {
      userId,
      deviceId: payload.deviceId,
      deviceName: payload.deviceName || 'Windows PC',
      platform: payload.platform || 'win32',
      osRelease: payload.osRelease || '',
      bridgeUrl: cleanUrl,
      deviceTokenEnc: encryptSecret(payload.deviceToken),
      hmacKeyEnc: encryptSecret(payload.hmacKey),
      pairedAt: payload.pairedAt || new Date().toISOString()
    };

    await withWriteLock(() => {
      const db = readDb();
      db.pairings[userId] = record;
      writeDb(db);
    });

    clearReconnectTimer(userId);
    updateRuntimeState(userId, {
      state: 'connected',
      connected: true,
      retryAttempt: 0,
      lastSeenAt: new Date().toISOString(),
      lastError: '',
      nextRetryAt: null
    });

    return this.getPublicStatus(userId, { probe: false });
  },

  async unpairDevice(userId) {
    if (!userId) return { paired: false, connected: false, state: 'unpaired' };
    clearReconnectTimer(userId);
    const record = getPairingRecord(userId);
    if (record) {
      await signedFetch(userId, 'POST', '/bridge/unpair', {}, 2500).catch(() => {});
      await withWriteLock(() => {
        const db = readDb();
        delete db.pairings[userId];
        writeDb(db);
      });
    }
    updateRuntimeState(userId, {
      state: 'unpaired',
      connected: false,
      retryAttempt: 0,
      lastError: '',
      nextRetryAt: null
    });
    return this.getPublicStatus(userId, { probe: false });
  },

  async probeConnection(userId) {
    const record = getPairingRecord(userId);
    if (!record) {
      const localHealth = await this.checkLocalHealth();
      const next = updateRuntimeState(userId, {
        state: 'unpaired',
        connected: false,
        lastError: ''
      });
      return {
        paired: false,
        connected: false,
        state: next.state,
        bridgeDetected: localHealth.reachable,
        detectedDeviceName: localHealth.deviceName || null,
        platform: localHealth.platform || null,
        osRelease: localHealth.osRelease || null
      };
    }

    const res = await signedFetch(userId, 'GET', '/bridge/status', null, 2500);
    const runtime = runtimeStateByUser.get(userId) || {};
    return {
      paired: true,
      connected: Boolean(res.ok && res.connected),
      state: res.ok && res.connected ? 'connected' : runtime.state || 'disconnected',
      deviceId: record.deviceId,
      deviceName: res.deviceName || record.deviceName,
      platform: res.platform || record.platform,
      osRelease: res.osRelease || record.osRelease,
      pairedAt: record.pairedAt,
      lastSeenAt: runtime.lastSeenAt || null,
      lastError: res.ok ? '' : res.error || runtime.lastError || '',
      retryAttempt: runtime.retryAttempt || 0,
      nextRetryAt: runtime.nextRetryAt || null,
      supportedActions: res.supportedActions || [],
      authorizedFolders: res.authorizedFolders || []
    };
  },

  async getPublicStatus(userId, { probe = true } = {}) {
    if (!userId) {
      return { paired: false, connected: false, state: 'unpaired', bridgeDetected: false };
    }
    if (probe) {
      return this.probeConnection(userId);
    }
    const record = getPairingRecord(userId);
    const runtime = runtimeStateByUser.get(userId) || {};
    if (!record) {
      return { paired: false, connected: false, state: 'unpaired', bridgeDetected: false };
    }
    return {
      paired: true,
      connected: Boolean(runtime.connected),
      state: runtime.state || 'disconnected',
      deviceId: record.deviceId,
      deviceName: record.deviceName,
      platform: record.platform,
      osRelease: record.osRelease,
      pairedAt: record.pairedAt,
      lastSeenAt: runtime.lastSeenAt || null,
      lastError: runtime.lastError || '',
      retryAttempt: runtime.retryAttempt || 0,
      nextRetryAt: runtime.nextRetryAt || null
    };
  },

  async syncAuthorizedFolders(userId, folders = []) {
    const record = getPairingRecord(userId);
    if (!record) return { synced: false };
    return signedFetch(userId, 'POST', '/bridge/folders', { folders }, 3000);
  },

  async listDeviceApps(userId) {
    const res = await signedFetch(userId, 'GET', '/bridge/apps', null, 5000);
    if (!res.ok) {
      return { ok: false, apps: [], error: res.error || 'Could not retrieve installed applications.' };
    }
    return { ok: true, apps: res.apps || [] };
  },

  async validateAction(userId, { actionType, args = {}, authorizedFolders = [] }) {
    return signedFetch(
      userId,
      'POST',
      '/bridge/validate',
      { actionType, args, authorizedFolders },
      4000
    );
  },

  async executeAction(userId, { actionType, args = {}, authorizedFolders = [], userApproved = false }) {
    const isLongAction = String(actionType || '').startsWith('bluetooth_') || actionType === 'install_software';
    const res = await signedFetch(
      userId,
      'POST',
      '/bridge/execute',
      {
        actionType,
        args,
        authorizedFolders,
        userApproved: Boolean(userApproved)
      },
      isLongAction ? 40000 : 25000
    );
    return {
      confirmed: Boolean(res.ok && res.confirmed),
      summary: res.summary || '',
      data: res.data || {},
      code: res.code || null,
      error: res.error || (res.confirmed ? '' : 'Device action did not confirm completion.')
    };
  },

  async getBluetoothStatus(userId) {
    return this.executeAction(userId, { actionType: 'bluetooth_status', args: {} });
  },

  async scanBluetoothDevices(userId, { timeoutMs = 4500, includeUnnamed = false } = {}) {
    return this.executeAction(userId, {
      actionType: 'bluetooth_scan',
      args: { timeoutMs, includeUnnamed }
    });
  },

  async setBluetoothPower(userId, enabled) {
    return this.executeAction(userId, {
      actionType: 'bluetooth_power',
      args: { enabled: Boolean(enabled) }
    });
  },

  async connectBluetoothDevice(userId, device, { autoEnableRadio = true } = {}) {
    return this.executeAction(userId, {
      actionType: 'bluetooth_connect',
      args: { action: 'connect', device, autoEnableRadio }
    });
  },

  async disconnectBluetoothDevice(userId, device) {
    return this.executeAction(userId, {
      actionType: 'bluetooth_connect',
      args: { action: 'disconnect', device }
    });
  },

  async pairBluetoothDevice(userId, device, { userApproved = false } = {}) {
    return this.executeAction(userId, {
      actionType: 'bluetooth_pair',
      args: { action: 'pair', device },
      userApproved: Boolean(userApproved)
    });
  },

  async unpairBluetoothDevice(userId, device, { userApproved = false } = {}) {
    return this.executeAction(userId, {
      actionType: 'bluetooth_pair',
      args: { action: 'unpair', device },
      userApproved: Boolean(userApproved)
    });
  },

  subscribeEvents(userId, listener) {
    const channel = `status:${userId}`;
    events.on(channel, listener);
    return () => events.off(channel, listener);
  },

  _enableMemoryOnlyForTests(enabled = true) {
    memoryOnlyMode = enabled;
    memoryPairings = { pairings: {} };
    runtimeStateByUser.clear();
    for (const t of reconnectTimers.values()) clearTimeout(t);
    reconnectTimers.clear();
  },

  _resetForTests() {
    memoryPairings = { pairings: {} };
    runtimeStateByUser.clear();
    for (const t of reconnectTimers.values()) clearTimeout(t);
    reconnectTimers.clear();
    if (!memoryOnlyMode && fs.existsSync(PAIRING_FILE)) {
      fs.writeFileSync(PAIRING_FILE, JSON.stringify({ pairings: {} }, null, 2), 'utf8');
    }
  }
};

module.exports = DeviceBridgeClient;
