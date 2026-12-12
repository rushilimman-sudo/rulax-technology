const fs = require('fs');
const path = require('path');
const MemoryEngine = require('./memoryEngine');
const IntegrationEngine = require('./integrationEngine');
const DeviceBridgeClient = require('../services/deviceBridgeClient');

const BLOCKED_SYSTEM_PATHS = [
  'c:\\windows',
  'c:\\program files',
  'c:\\program files (x86)',
  '/etc',
  '/usr',
  '/bin',
  '/sbin',
  '/system',
  '/library',
  '/root'
];

const SENSITIVE_FILE_PATTERNS = [
  /^\.env(?:\.|$)/i,
  /\.pem$/i,
  /\.key$/i,
  /^id_rsa/i,
  /^id_ed25519/i,
  /credentials\.json$/i,
  /secrets?\.(json|ya?ml|txt)$/i
];

const MAX_READ_BYTES = 64 * 1024;

function normalizeResolvedPath(targetPath) {
  return path.resolve(String(targetPath || '').trim());
}

function isDangerousSystemRoot(resolvedPath) {
  const lower = resolvedPath.toLowerCase();
  const parsed = path.parse(resolvedPath);
  if (lower === parsed.root.toLowerCase()) return true;
  return BLOCKED_SYSTEM_PATHS.some((sys) => lower === sys || lower.startsWith(`${sys}${path.sep}`));
}

function isSensitiveFilename(targetPath) {
  const base = path.basename(targetPath);
  if (SENSITIVE_FILE_PATTERNS.some((re) => re.test(base))) return true;
  const normalized = targetPath.replace(/\\/g, '/').toLowerCase();
  return normalized.includes('/.git/config') || normalized.includes('/.ssh/');
}

function isWithinDirectory(candidatePath, rootDir) {
  const resolvedCandidate = normalizeResolvedPath(candidatePath);
  const resolvedRoot = normalizeResolvedPath(rootDir);
  const rel = path.relative(resolvedRoot, resolvedCandidate);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

/**
 * Sandboxed, permission-controlled Computer Interaction Engine.
 * Operates strictly within explicitly authorized project folders and approved web apps.
 */
const ComputerEngine = {
  async listAuthorizedFolders(userId) {
    if (!userId) return [];
    const prefs = await MemoryEngine.getPreferences(userId);
    return prefs.allowedProjectFolders || [];
  },

  async authorizeFolder(userId, folderPath) {
    if (!userId) {
      const err = new Error('Authentication required to authorize project folders.');
      err.statusCode = 401;
      throw err;
    }
    const raw = String(folderPath || '').trim();
    if (!raw) {
      const err = new Error('A valid folder path is required.');
      err.statusCode = 400;
      throw err;
    }

    const resolved = normalizeResolvedPath(raw);
    if (isDangerousSystemRoot(resolved)) {
      const err = new Error('System and root directories cannot be authorized for assistant access.');
      err.statusCode = 403;
      throw err;
    }

    if (!fs.existsSync(resolved) || !fs.statSync(resolved).isDirectory()) {
      const err = new Error(`Folder does not exist or is not a directory: ${resolved}`);
      err.statusCode = 400;
      throw err;
    }

    const existing = await this.listAuthorizedFolders(userId);
    const updated = Array.from(new Set([...existing, resolved]));
    await MemoryEngine.updatePreferences(userId, { allowedProjectFolders: updated });
    await DeviceBridgeClient.syncAuthorizedFolders(userId, updated).catch(() => {});
    return updated;
  },

  async revokeFolder(userId, folderPath) {
    if (!userId) {
      const err = new Error('Authentication required.');
      err.statusCode = 401;
      throw err;
    }
    const resolved = normalizeResolvedPath(folderPath);
    const existing = await this.listAuthorizedFolders(userId);
    const updated = existing.filter((f) => normalizeResolvedPath(f) !== resolved);
    await MemoryEngine.updatePreferences(userId, { allowedProjectFolders: updated });
    await DeviceBridgeClient.syncAuthorizedFolders(userId, updated).catch(() => {});
    return updated;
  },

  async assertAuthorizedPath(userId, targetPath, { allowSensitive = false } = {}) {
    const folders = await this.listAuthorizedFolders(userId);
    if (folders.length === 0) {
      const err = new Error(
        'No project folders are authorized yet. Add an authorized folder in Control Center -> Integrations & Folders first.'
      );
      err.statusCode = 403;
      err.code = 'NO_AUTHORIZED_FOLDERS';
      throw err;
    }

    const resolved = normalizeResolvedPath(targetPath);
    const matchedRoot = folders.find((root) => isWithinDirectory(resolved, root));
    if (!matchedRoot) {
      const err = new Error(
        `Access denied: "${resolved}" is outside your explicitly authorized project folders.`
      );
      err.statusCode = 403;
      err.code = 'PATH_NOT_AUTHORIZED';
      throw err;
    }

    if (!allowSensitive && isSensitiveFilename(resolved)) {
      const err = new Error(
        `Access denied: sensitive credential or secret file "${path.basename(resolved)}" cannot be accessed.`
      );
      err.statusCode = 403;
      err.code = 'SENSITIVE_FILE_BLOCKED';
      throw err;
    }

    return { resolved, matchedRoot };
  },

  async readAuthorizedFile(userId, targetPath) {
    const { resolved, matchedRoot } = await this.assertAuthorizedPath(userId, targetPath);
    if (!fs.existsSync(resolved)) {
      const err = new Error(`File not found: ${resolved}`);
      err.statusCode = 404;
      throw err;
    }
    const stat = fs.statSync(resolved);
    if (!stat.isFile()) {
      const err = new Error('Target path is not a regular file.');
      err.statusCode = 400;
      throw err;
    }

    const sliceBytes = Math.min(stat.size, MAX_READ_BYTES);
    const fd = fs.openSync(resolved, 'r');
    try {
      const buffer = Buffer.alloc(sliceBytes);
      fs.readSync(fd, buffer, 0, sliceBytes, 0);
      return {
        path: resolved,
        rootFolder: matchedRoot,
        sizeBytes: stat.size,
        truncated: stat.size > MAX_READ_BYTES,
        content: buffer.toString('utf8')
      };
    } finally {
      fs.closeSync(fd);
    }
  },

  async writeAuthorizedDocument(userId, targetPath, content) {
    const { resolved, matchedRoot } = await this.assertAuthorizedPath(userId, targetPath);
    const parent = path.dirname(resolved);
    if (!fs.existsSync(parent)) {
      fs.mkdirSync(parent, { recursive: true });
    }
    fs.writeFileSync(resolved, String(content || ''), 'utf8');
    return {
      path: resolved,
      rootFolder: matchedRoot,
      bytesWritten: Buffer.byteLength(String(content || ''), 'utf8')
    };
  },

  async getCapabilityStatus(userId) {
    const [desktopBridge, deviceStatus, folders] = await Promise.all([
      IntegrationEngine.getIntegrationStatus(userId, 'desktop_companion'),
      userId ? DeviceBridgeClient.getPublicStatus(userId, { probe: true }) : Promise.resolve({ paired: false, connected: false, state: 'unpaired' }),
      this.listAuthorizedFolders(userId)
    ]);
    const connected = Boolean(deviceStatus?.connected || desktopBridge?.configured);
    return {
      authorizedFoldersCount: folders.length,
      authorizedFolders: folders,
      browserAppLaunch: true,
      authorizedFileAccess: true,
      desktopAutomationConnected: connected,
      deviceBridge: deviceStatus,
      note: deviceStatus?.connected
        ? `Rulax Device Bridge connected (${deviceStatus.deviceName || 'Windows PC'}).`
        : deviceStatus?.paired
        ? 'Rulax Device Bridge is paired but currently offline.'
        : 'Rulax Device Bridge is not paired yet; only browser launches and authorized folder inspection are active.'
    };
  }
};

module.exports = ComputerEngine;
