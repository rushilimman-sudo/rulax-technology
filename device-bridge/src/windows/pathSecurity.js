const fs = require('fs');
const path = require('path');

const BLOCKED_SYSTEM_PATHS = [
  'c:\\windows',
  'c:\\program files',
  'c:\\program files (x86)',
  'c:\\programdata',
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
  /\.pfx$/i,
  /\.p12$/i,
  /^id_rsa/i,
  /^id_ed25519/i,
  /credentials\.json$/i,
  /secrets?\.(json|ya?ml|txt)$/i
];

const BLOCKED_OPEN_EXTENSIONS = new Set([
  '.exe',
  '.bat',
  '.cmd',
  '.ps1',
  '.psm1',
  '.vbs',
  '.vbe',
  '.js',
  '.jse',
  '.wsf',
  '.wsh',
  '.msi',
  '.msp',
  '.scr',
  '.com',
  '.hta',
  '.cpl',
  '.reg'
]);

function normalizePath(targetPath) {
  return path.resolve(String(targetPath || '').trim());
}

function isDangerousSystemRoot(resolvedPath) {
  const lower = resolvedPath.toLowerCase();
  const parsed = path.parse(resolvedPath);
  if (lower === parsed.root.toLowerCase()) return true;
  if (BLOCKED_SYSTEM_PATHS.some((sys) => lower === sys || lower.startsWith(`${sys}${path.sep}`))) {
    return true;
  }
  const normalizedSlash = lower.replace(/\\/g, '/');
  return normalizedSlash.includes('/appdata/local/microsoft/credentials') ||
    normalizedSlash.includes('/appdata/roaming/microsoft/credentials');
}

function isSensitiveFilename(targetPath) {
  const base = path.basename(targetPath);
  if (SENSITIVE_FILE_PATTERNS.some((re) => re.test(base))) return true;
  const normalized = targetPath.replace(/\\/g, '/').toLowerCase();
  return normalized.includes('/.git/config') || normalized.includes('/.ssh/');
}

function isWithinDirectory(candidatePath, rootDir) {
  const resolvedCandidate = normalizePath(candidatePath);
  const resolvedRoot = normalizePath(rootDir);
  const rel = path.relative(resolvedRoot, resolvedCandidate);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

function validateFolderAuthorization(folderPath) {
  const raw = String(folderPath || '').trim();
  if (!raw) {
    return { ok: false, error: 'Folder path is required.' };
  }
  const resolved = normalizePath(raw);
  if (isDangerousSystemRoot(resolved)) {
    return { ok: false, error: 'System and root directories cannot be authorized.' };
  }
  if (!fs.existsSync(resolved) || !fs.statSync(resolved).isDirectory()) {
    return { ok: false, error: `Folder does not exist or is not a directory: ${resolved}` };
  }
  const real = fs.realpathSync(resolved);
  if (isDangerousSystemRoot(real)) {
    return { ok: false, error: 'Resolved folder points to a protected system directory.' };
  }
  return { ok: true, resolved: real };
}

function resolveAuthorizedTarget(targetPath, authorizedFolders, { mustExist = true, allowExecutable = false } = {}) {
  if (!Array.isArray(authorizedFolders) || authorizedFolders.length === 0) {
    return {
      ok: false,
      code: 'NO_AUTHORIZED_FOLDERS',
      error: 'No folders are authorized on this device. Authorize a folder in Rulax Control Center first.'
    };
  }

  const raw = String(targetPath || '').trim();
  if (!raw) {
    return { ok: false, code: 'INVALID_PATH', error: 'File path is required.' };
  }

  const resolved = normalizePath(raw);
  if (isDangerousSystemRoot(resolved)) {
    return { ok: false, code: 'SYSTEM_PATH_BLOCKED', error: 'Access to system directories is blocked.' };
  }
  if (isSensitiveFilename(resolved)) {
    return {
      ok: false,
      code: 'SENSITIVE_FILE_BLOCKED',
      error: `Access denied: sensitive file "${path.basename(resolved)}" cannot be accessed.`
    };
  }

  const matchedRoot = authorizedFolders.find((root) => isWithinDirectory(resolved, root));
  if (!matchedRoot) {
    return {
      ok: false,
      code: 'PATH_NOT_AUTHORIZED',
      error: `Access denied: "${resolved}" is outside your authorized folders.`
    };
  }

  let finalPath = resolved;
  if (fs.existsSync(resolved)) {
    finalPath = fs.realpathSync(resolved);
    if (!isWithinDirectory(finalPath, fs.realpathSync(matchedRoot))) {
      return {
        ok: false,
        code: 'SYMLINK_ESCAPE_BLOCKED',
        error: 'Access denied: symlink points outside the authorized folder.'
      };
    }
    if (isSensitiveFilename(finalPath)) {
      return {
        ok: false,
        code: 'SENSITIVE_FILE_BLOCKED',
        error: `Access denied: sensitive file "${path.basename(finalPath)}" cannot be accessed.`
      };
    }
  } else if (mustExist) {
    return { ok: false, code: 'NOT_FOUND', error: `Path not found: ${resolved}` };
  } else {
    const parent = path.dirname(resolved);
    if (fs.existsSync(parent)) {
      const realParent = fs.realpathSync(parent);
      if (!isWithinDirectory(realParent, fs.realpathSync(matchedRoot))) {
        return {
          ok: false,
          code: 'SYMLINK_ESCAPE_BLOCKED',
          error: 'Access denied: target parent points outside the authorized folder.'
        };
      }
    }
  }

  if (!allowExecutable) {
    const ext = path.extname(finalPath).toLowerCase();
    if (BLOCKED_OPEN_EXTENSIONS.has(ext)) {
      return {
        ok: false,
        code: 'EXECUTABLE_BLOCKED',
        error: `Opening executable or script file "${path.basename(finalPath)}" is blocked for safety. Use Open Approved Application for apps.`
      };
    }
  }

  return { ok: true, resolved: finalPath, matchedRoot };
}

module.exports = {
  normalizePath,
  isDangerousSystemRoot,
  isSensitiveFilename,
  isWithinDirectory,
  validateFolderAuthorization,
  resolveAuthorizedTarget,
  BLOCKED_OPEN_EXTENSIONS
};
