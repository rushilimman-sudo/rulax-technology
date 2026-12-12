const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');
const { promisify } = require('util');
const ComputerEngine = require('./computerEngine');

const execFileAsync = promisify(execFile);

const IGNORED_DIRS = new Set(['node_modules', '.git', '.next', 'dist', 'build', '.cache', '__pycache__', '.venv']);

function detectProjectStack(rootPath) {
  const markers = [];
  const check = (file, label) => {
    if (fs.existsSync(path.join(rootPath, file))) markers.push(label);
  };
  check('package.json', 'Node.js / JavaScript');
  check('tsconfig.json', 'TypeScript');
  check('pyproject.toml', 'Python');
  check('requirements.txt', 'Python');
  check('Cargo.toml', 'Rust');
  check('go.mod', 'Go');
  check('vite.config.js', 'Vite');
  check('next.config.js', 'Next.js');
  check('tailwind.config.js', 'Tailwind CSS');
  return [...new Set(markers)];
}

/**
 * Development & Coding Assistance Engine for authorized project folders and safe read-only Git inspection.
 */
const CodingEngine = {
  async inspectProjectStructure(userId, folderPath = null, { maxDepth = 3, maxEntries = 80 } = {}) {
    const folders = await ComputerEngine.listAuthorizedFolders(userId);
    const target = folderPath || folders[0];
    if (!target) {
      const err = new Error(
        'No authorized project folder specified or configured. Authorize a project folder in Control Center first.'
      );
      err.statusCode = 403;
      err.code = 'NO_AUTHORIZED_FOLDERS';
      throw err;
    }

    const { resolved, matchedRoot } = await ComputerEngine.assertAuthorizedPath(userId, target);
    if (!fs.existsSync(resolved) || !fs.statSync(resolved).isDirectory()) {
      const err = new Error(`Project directory not found: ${resolved}`);
      err.statusCode = 404;
      throw err;
    }

    const entries = [];
    const safeDepth = Math.min(Math.max(Number(maxDepth) || 3, 1), 4);
    const safeMaxEntries = Math.min(Math.max(Number(maxEntries) || 80, 10), 150);

    function walk(dir, depth) {
      if (depth > safeDepth || entries.length >= safeMaxEntries) return;
      const dirEntries = fs.readdirSync(dir, { withFileTypes: true });
      for (const entry of dirEntries) {
        if (entries.length >= safeMaxEntries) break;
        if (entry.isDirectory() && IGNORED_DIRS.has(entry.name)) continue;
        if (/^\.env/i.test(entry.name)) continue;
        const full = path.join(dir, entry.name);
        const rel = path.relative(resolved, full).replace(/\\/g, '/');
        entries.push({
          path: rel,
          type: entry.isDirectory() ? 'directory' : 'file'
        });
        if (entry.isDirectory()) {
          walk(full, depth + 1);
        }
      }
    }

    walk(resolved, 1);

    return {
      rootFolder: matchedRoot,
      inspectedPath: resolved,
      detectedStack: detectProjectStack(resolved),
      entryCount: entries.length,
      truncated: entries.length >= safeMaxEntries,
      entries
    };
  },

  async inspectGitStatus(userId, folderPath = null) {
    const folders = await ComputerEngine.listAuthorizedFolders(userId);
    const target = folderPath || folders[0];
    if (!target) {
      const err = new Error('No authorized project folder available for Git inspection.');
      err.statusCode = 403;
      err.code = 'NO_AUTHORIZED_FOLDERS';
      throw err;
    }

    const { resolved } = await ComputerEngine.assertAuthorizedPath(userId, target);
    if (!fs.existsSync(path.join(resolved, '.git'))) {
      return {
        isGitRepo: false,
        path: resolved,
        message: 'The authorized folder is not a Git repository.'
      };
    }

    try {
      const [statusRes, logRes] = await Promise.all([
        execFileAsync('git', ['status', '--short', '--branch'], { cwd: resolved, timeout: 4000 }),
        execFileAsync('git', ['log', '-n', '5', '--oneline'], { cwd: resolved, timeout: 4000 }).catch(() => ({
          stdout: ''
        }))
      ]);

      return {
        isGitRepo: true,
        path: resolved,
        status: String(statusRes.stdout || '').trim(),
        recentCommits: String(logRes.stdout || '')
          .trim()
          .split(/\r?\n/)
          .filter(Boolean)
      };
    } catch (err) {
      return {
        isGitRepo: true,
        path: resolved,
        error: err.message || 'Unable to execute read-only git inspection.'
      };
    }
  }
};

module.exports = CodingEngine;
