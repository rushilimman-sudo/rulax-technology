const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');

const DEFAULT_PORT = Number(process.env.RULAX_BRIDGE_PORT) || 48795;
const BIND_HOST = '127.0.0.1';
const PAIRING_TTL_MS = 10 * 60 * 1000;

function getDataDir() {
  if (process.env.RULAX_BRIDGE_DATA_DIR) {
    return path.resolve(process.env.RULAX_BRIDGE_DATA_DIR);
  }
  if (process.platform === 'win32' && process.env.LOCALAPPDATA) {
    return path.join(process.env.LOCALAPPDATA, 'RulaxDeviceBridge');
  }
  return path.join(__dirname, '../data');
}

function getConfigPath() {
  return path.join(getDataDir(), 'bridge-config.json');
}

function getAllowedOrigins() {
  const raw =
    process.env.RULAX_BRIDGE_ALLOWED_ORIGINS ||
    'http://localhost:3000,http://127.0.0.1:3000,http://localhost:5000,http://127.0.0.1:5000';
  return raw
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

function generatePairingCode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const pick = (len) => {
    const bytes = crypto.randomBytes(len);
    let out = '';
    for (let i = 0; i < len; i += 1) {
      out += chars[bytes[i] % chars.length];
    }
    return out;
  };
  return `RULAX-${pick(4)}-${pick(4)}`;
}

function hashSecret(value) {
  return crypto.createHash('sha256').update(String(value || ''), 'utf8').digest('hex');
}

function createInitialConfig() {
  return {
    version: 1,
    deviceId: crypto.randomUUID(),
    deviceName: os.hostname(),
    platform: process.platform,
    createdAt: new Date().toISOString(),
    pairing: null,
    activePairingCodeHash: null,
    activePairingCodeExpiresAt: null,
    authorizedFolders: [],
    approvedApps: []
  };
}

function readConfig() {
  const dataDir = getDataDir();
  const configPath = getConfigPath();
  if (!fs.existsSync(dataDir)) {
    fs.mkdirSync(dataDir, { recursive: true });
  }
  if (!fs.existsSync(configPath)) {
    const initial = createInitialConfig();
    writeConfig(initial);
    return initial;
  }
  try {
    const raw = fs.readFileSync(configPath, 'utf8');
    const parsed = JSON.parse(raw);
    return {
      ...createInitialConfig(),
      ...(parsed && typeof parsed === 'object' ? parsed : {})
    };
  } catch {
    const fallback = createInitialConfig();
    writeConfig(fallback);
    return fallback;
  }
}

function writeConfig(cfg) {
  const dataDir = getDataDir();
  const configPath = getConfigPath();
  if (!fs.existsSync(dataDir)) {
    fs.mkdirSync(dataDir, { recursive: true });
  }
  const tmpPath = `${configPath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(cfg, null, 2), { encoding: 'utf8', mode: 0o600 });
  fs.renameSync(tmpPath, configPath);
}

function issueNewPairingCode() {
  const cfg = readConfig();
  const code = generatePairingCode();
  const expiresAt = new Date(Date.now() + PAIRING_TTL_MS).toISOString();
  cfg.activePairingCodeHash = hashSecret(code.toUpperCase());
  cfg.activePairingCodeExpiresAt = expiresAt;
  writeConfig(cfg);
  return {
    pairingCode: code,
    expiresAt,
    deviceId: cfg.deviceId,
    deviceName: cfg.deviceName
  };
}

module.exports = {
  DEFAULT_PORT,
  BIND_HOST,
  PAIRING_TTL_MS,
  getDataDir,
  getConfigPath,
  getAllowedOrigins,
  hashSecret,
  readConfig,
  writeConfig,
  issueNewPairingCode
};
