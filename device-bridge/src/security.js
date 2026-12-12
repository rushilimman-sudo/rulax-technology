const crypto = require('crypto');
const { getAllowedOrigins, hashSecret, readConfig } = require('./config');

const MAX_CLOCK_SKEW_MS = 60 * 1000;
const NONCE_TTL_MS = 120 * 1000;
const seenNonces = new Map();

function pruneNonces(now = Date.now()) {
  for (const [nonce, expiresAt] of seenNonces.entries()) {
    if (expiresAt <= now) {
      seenNonces.delete(nonce);
    }
  }
}

function safeEqualHex(a, b) {
  const bufA = Buffer.from(String(a || ''), 'utf8');
  const bufB = Buffer.from(String(b || ''), 'utf8');
  if (bufA.length === 0 || bufA.length !== bufB.length) {
    return false;
  }
  return crypto.timingSafeEqual(bufA, bufB);
}

function isLoopbackAddress(remoteAddress) {
  const addr = String(remoteAddress || '');
  return addr === '127.0.0.1' || addr === '::1' || addr === '::ffff:127.0.0.1';
}

function isValidLocalHostHeader(hostHeader, port) {
  if (!hostHeader) return false;
  const host = String(hostHeader).toLowerCase().trim();
  return (
    host === `127.0.0.1:${port}` ||
    host === `localhost:${port}` ||
    host === '127.0.0.1' ||
    host === 'localhost'
  );
}

function validateOrigin(req, res) {
  const origin = req.headers.origin;
  if (!origin) return true;
  const allowed = getAllowedOrigins();
  if (!allowed.includes(origin)) {
    return false;
  }
  res.setHeader('Access-Control-Allow-Origin', origin);
  res.setHeader('Vary', 'Origin');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader(
    'Access-Control-Allow-Headers',
    'Content-Type, Authorization, X-Rulax-Device-Id, X-Rulax-Timestamp, X-Rulax-Nonce, X-Rulax-Signature'
  );
  return true;
}

function verifyPairingCode(submittedCode) {
  const cfg = readConfig();
  if (!cfg.activePairingCodeHash || !cfg.activePairingCodeExpiresAt) {
    return { valid: false, reason: 'No active pairing code. Generate a pairing code in Rulax Device Bridge.' };
  }
  if (new Date(cfg.activePairingCodeExpiresAt).getTime() <= Date.now()) {
    return { valid: false, reason: 'Pairing code expired. Press [R] in Rulax Device Bridge to generate a new code.' };
  }
  const normalized = String(submittedCode || '').trim().toUpperCase();
  if (!normalized) {
    return { valid: false, reason: 'Pairing code is required.' };
  }
  const submittedHash = hashSecret(normalized);
  if (!safeEqualHex(submittedHash, cfg.activePairingCodeHash)) {
    return { valid: false, reason: 'Invalid pairing code.' };
  }
  return { valid: true, config: cfg };
}

function computeSignature({ method, path, timestamp, nonce, rawBody, hmacKey }) {
  const payload = `${String(method).toUpperCase()}\n${path}\n${timestamp}\n${nonce}\n${rawBody || ''}`;
  return crypto.createHmac('sha256', hmacKey).update(payload, 'utf8').digest('hex');
}

function verifyAuthenticatedRequest(req, rawBody) {
  const cfg = readConfig();
  if (!cfg.pairing || !cfg.pairing.tokenHash || !cfg.pairing.hmacKey) {
    return { ok: false, status: 401, code: 'NOT_PAIRED', message: 'Device bridge is not paired yet.' };
  }

  const authHeader = String(req.headers.authorization || '');
  if (!authHeader.startsWith('Bearer ')) {
    return { ok: false, status: 401, code: 'MISSING_TOKEN', message: 'Missing bearer token.' };
  }
  const token = authHeader.slice(7).trim();
  const tokenHash = hashSecret(token);
  if (!safeEqualHex(tokenHash, cfg.pairing.tokenHash)) {
    return { ok: false, status: 401, code: 'INVALID_TOKEN', message: 'Invalid bridge device token.' };
  }

  const deviceIdHeader = String(req.headers['x-rulax-device-id'] || '');
  if (!safeEqualHex(deviceIdHeader, cfg.deviceId)) {
    return { ok: false, status: 401, code: 'INVALID_DEVICE_ID', message: 'Device ID mismatch.' };
  }

  const timestamp = Number(req.headers['x-rulax-timestamp']);
  const now = Date.now();
  if (!Number.isFinite(timestamp) || Math.abs(now - timestamp) > MAX_CLOCK_SKEW_MS) {
    return { ok: false, status: 401, code: 'STALE_TIMESTAMP', message: 'Request timestamp expired or invalid.' };
  }

  const nonce = String(req.headers['x-rulax-nonce'] || '').trim();
  if (!nonce || nonce.length < 12 || nonce.length > 128) {
    return { ok: false, status: 401, code: 'INVALID_NONCE', message: 'Invalid request nonce.' };
  }
  pruneNonces(now);
  if (seenNonces.has(nonce)) {
    return { ok: false, status: 401, code: 'REPLAY_DETECTED', message: 'Duplicate request nonce rejected.' };
  }

  const signature = String(req.headers['x-rulax-signature'] || '').trim();
  const expectedSig = computeSignature({
    method: req.method,
    path: req.url.split('?')[0],
    timestamp: String(req.headers['x-rulax-timestamp']),
    nonce,
    rawBody,
    hmacKey: cfg.pairing.hmacKey
  });
  if (!safeEqualHex(signature, expectedSig)) {
    return { ok: false, status: 401, code: 'INVALID_SIGNATURE', message: 'Request signature verification failed.' };
  }

  seenNonces.set(nonce, now + NONCE_TTL_MS);
  return { ok: true, config: cfg };
}

module.exports = {
  safeEqualHex,
  isLoopbackAddress,
  isValidLocalHostHeader,
  validateOrigin,
  verifyPairingCode,
  computeSignature,
  verifyAuthenticatedRequest
};
