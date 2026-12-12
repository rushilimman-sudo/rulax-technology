const http = require('http');
const os = require('os');
const crypto = require('crypto');
const {
  BIND_HOST,
  DEFAULT_PORT,
  hashSecret,
  readConfig,
  writeConfig
} = require('./config');
const {
  isLoopbackAddress,
  isValidLocalHostHeader,
  validateOrigin,
  verifyPairingCode,
  verifyAuthenticatedRequest
} = require('./security');
const { getActionDefinition, listSupportedActions, listAvailableApps } = require('./actionAllowlist');
const { validateFolderAuthorization } = require('./windows/pathSecurity');

const MAX_BODY_BYTES = 128 * 1024;

function sendJson(res, statusCode, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff'
  });
  res.end(body);
}

function readRequestBody(req) {
  return new Promise((resolve, reject) => {
    let total = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > MAX_BODY_BYTES) {
        reject(Object.assign(new Error('Request body too large.'), { statusCode: 413 }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      resolve(Buffer.concat(chunks).toString('utf8'));
    });
    req.on('error', reject);
  });
}

function createBridgeServer({ port = DEFAULT_PORT, onPairingChanged = null } = {}) {
  const server = http.createServer(async (req, res) => {
    try {
      if (!isLoopbackAddress(req.socket.remoteAddress)) {
        return sendJson(res, 403, {
          ok: false,
          code: 'LOOPBACK_ONLY',
          error: 'Rulax Device Bridge accepts local loopback connections only.'
        });
      }

      if (!isValidLocalHostHeader(req.headers.host, port)) {
        return sendJson(res, 403, {
          ok: false,
          code: 'INVALID_HOST',
          error: 'Invalid local host header.'
        });
      }

      if (!validateOrigin(req, res)) {
        return sendJson(res, 403, {
          ok: false,
          code: 'UNAUTHORIZED_ORIGIN',
          error: 'Origin is not authorized to access Rulax Device Bridge.'
        });
      }

      if (req.method === 'OPTIONS') {
        res.writeHead(204);
        res.end();
        return;
      }

      const urlPath = (req.url || '/').split('?')[0];

      if (req.method === 'GET' && urlPath === '/bridge/health') {
        const cfg = readConfig();
        return sendJson(res, 200, {
          ok: true,
          service: 'rulax-device-bridge',
          version: '1.0.0',
          deviceId: cfg.deviceId,
          deviceName: cfg.deviceName || os.hostname(),
          platform: process.platform,
          osRelease: os.release(),
          paired: Boolean(cfg.pairing && cfg.pairing.tokenHash),
          supportedActions: listSupportedActions().map((a) => a.actionType),
          timestamp: new Date().toISOString()
        });
      }

      const rawBody = req.method === 'POST' ? await readRequestBody(req) : '';

      if (req.method === 'POST' && urlPath === '/bridge/pair') {
        let parsed = {};
        try {
          parsed = rawBody ? JSON.parse(rawBody) : {};
        } catch {
          return sendJson(res, 400, { ok: false, error: 'Invalid JSON body.' });
        }

        const check = verifyPairingCode(parsed.pairingCode);
        if (!check.valid) {
          return sendJson(res, 401, { ok: false, code: 'INVALID_PAIRING_CODE', error: check.reason });
        }

        const cfg = check.config;
        const deviceToken = crypto.randomBytes(32).toString('hex');
        const hmacKey = crypto.randomBytes(32).toString('hex');
        const nowIso = new Date().toISOString();

        cfg.pairing = {
          userId: String(parsed.userId || '').slice(0, 128),
          clientOrigin: String(parsed.clientOrigin || '').slice(0, 200),
          tokenHash: hashSecret(deviceToken),
          hmacKey,
          pairedAt: nowIso,
          lastSeenAt: nowIso
        };
        // Single-use pairing code: clear immediately after successful pairing.
        cfg.activePairingCodeHash = null;
        cfg.activePairingCodeExpiresAt = null;
        writeConfig(cfg);
        onPairingChanged?.(true, cfg);

        return sendJson(res, 200, {
          ok: true,
          deviceId: cfg.deviceId,
          deviceName: cfg.deviceName || os.hostname(),
          platform: process.platform,
          osRelease: os.release(),
          deviceToken,
          hmacKey,
          supportedActions: listSupportedActions(),
          pairedAt: nowIso
        });
      }

      // All remaining endpoints require Bearer + HMAC-SHA256 signature + nonce + timestamp.
      const auth = verifyAuthenticatedRequest(req, rawBody);
      if (!auth.ok) {
        return sendJson(res, auth.status, { ok: false, code: auth.code, error: auth.message });
      }

      const cfg = auth.config;
      cfg.pairing.lastSeenAt = new Date().toISOString();
      writeConfig(cfg);

      if (req.method === 'GET' && urlPath === '/bridge/status') {
        return sendJson(res, 200, {
          ok: true,
          connected: true,
          deviceId: cfg.deviceId,
          deviceName: cfg.deviceName || os.hostname(),
          platform: process.platform,
          osRelease: os.release(),
          arch: os.arch(),
          uptimeSeconds: Math.round(process.uptime()),
          authorizedFolders: cfg.authorizedFolders || [],
          supportedActions: listSupportedActions(),
          pairedAt: cfg.pairing.pairedAt,
          timestamp: new Date().toISOString()
        });
      }

      if (req.method === 'GET' && urlPath === '/bridge/apps') {
        const apps = listAvailableApps().map(({ appId, name, source }) => ({
          appId,
          name,
          source
        }));
        return sendJson(res, 200, { ok: true, apps });
      }

      let body = {};
      if (req.method === 'POST') {
        try {
          body = rawBody ? JSON.parse(rawBody) : {};
        } catch {
          return sendJson(res, 400, { ok: false, error: 'Invalid JSON body.' });
        }
      }

      if (req.method === 'POST' && urlPath === '/bridge/folders') {
        const incoming = Array.isArray(body.folders) ? body.folders : [];
        const validated = [];
        const rejected = [];
        for (const f of incoming) {
          const check = validateFolderAuthorization(f);
          if (check.ok) {
            if (!validated.includes(check.resolved)) validated.push(check.resolved);
          } else {
            rejected.push({ folder: f, error: check.error });
          }
        }
        cfg.authorizedFolders = validated;
        writeConfig(cfg);
        return sendJson(res, 200, {
          ok: true,
          authorizedFolders: validated,
          rejected
        });
      }

      if (req.method === 'POST' && urlPath === '/bridge/unpair') {
        cfg.pairing = null;
        writeConfig(cfg);
        onPairingChanged?.(false, cfg);
        return sendJson(res, 200, { ok: true, paired: false });
      }

      if (req.method === 'POST' && urlPath === '/bridge/validate') {
        const def = getActionDefinition(body.actionType);
        if (!def) {
          return sendJson(res, 400, {
            ok: false,
            valid: false,
            code: 'ACTION_NOT_ALLOWLISTED',
            error: `Action "${body.actionType}" is not in the Rulax Device Bridge allowlist.`
          });
        }
        const authorizedFolders = Array.isArray(body.authorizedFolders)
          ? body.authorizedFolders.filter((f) => validateFolderAuthorization(f).ok)
          : cfg.authorizedFolders || [];
        const validation = def.validate(body.args || {}, { authorizedFolders });
        return sendJson(res, validation.valid ? 200 : 400, {
          ok: validation.valid,
          valid: validation.valid,
          actionType: def.actionType,
          sensitive: def.sensitive,
          normalizedArgs: validation.normalizedArgs || null,
          resolvedTarget: validation.resolvedTarget
            ? { appId: validation.resolvedTarget.appId, name: validation.resolvedTarget.name }
            : null,
          code: validation.code || null,
          error: validation.error || null
        });
      }

      if (req.method === 'POST' && urlPath === '/bridge/execute') {
        const def = getActionDefinition(body.actionType);
        if (!def) {
          return sendJson(res, 400, {
            ok: false,
            confirmed: false,
            code: 'ACTION_NOT_ALLOWLISTED',
            error: `Action "${body.actionType}" is not in the Rulax Device Bridge allowlist.`
          });
        }

        if (def.sensitive && body.userApproved !== true) {
          return sendJson(res, 403, {
            ok: false,
            confirmed: false,
            code: 'APPROVAL_REQUIRED',
            error: `Sensitive device action "${def.actionType}" requires explicit user approval before Windows execution.`
          });
        }

        const authorizedFolders = Array.isArray(body.authorizedFolders)
          ? body.authorizedFolders
              .map((f) => validateFolderAuthorization(f))
              .filter((r) => r.ok)
              .map((r) => r.resolved)
          : cfg.authorizedFolders || [];

        const validation = def.validate(body.args || {}, { authorizedFolders });
        if (!validation.valid) {
          return sendJson(res, 400, {
            ok: false,
            confirmed: false,
            code: validation.code || 'INVALID_ARGS',
            error: validation.error
          });
        }

        const result = await def.execute(validation.normalizedArgs, { authorizedFolders });
        return sendJson(res, result.confirmed ? 200 : 422, {
          ok: Boolean(result.confirmed),
          actionType: def.actionType,
          sensitive: def.sensitive,
          confirmed: Boolean(result.confirmed),
          summary: result.summary || '',
          data: result.data || {},
          ...(result.error ? { error: result.error } : {}),
          ...(result.code ? { code: result.code } : {}),
          executedAt: new Date().toISOString()
        });
      }

      return sendJson(res, 404, { ok: false, error: 'Bridge endpoint not found.' });
    } catch (err) {
      return sendJson(res, err.statusCode || 500, {
        ok: false,
        confirmed: false,
        error: err.message || 'Internal bridge error.'
      });
    }
  });

  return server;
}

function startBridgeServer(options = {}) {
  const port = options.port || DEFAULT_PORT;
  const server = createBridgeServer({ ...options, port });
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, BIND_HOST, () => {
      resolve({ server, host: BIND_HOST, port: server.address().port });
    });
  });
}

module.exports = {
  createBridgeServer,
  startBridgeServer
};
