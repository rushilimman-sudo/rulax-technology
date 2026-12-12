const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

const BLOCKED_APP_KEYWORDS = [
  'uninstall',
  'cmd',
  'command prompt',
  'powershell',
  'pwsh',
  'terminal',
  'regedit',
  'registry editor',
  'diskpart',
  'format'
];

const WIN_ROOT = process.env.SystemRoot || 'C:\\Windows';

const BUILTIN_WINDOWS_APPS = [
  {
    appId: 'notepad',
    name: 'Notepad',
    aliases: ['notepad', 'notepad.exe', 'text editor'],
    target: path.join(WIN_ROOT, 'System32', 'notepad.exe'),
    launchType: 'exe'
  },
  {
    appId: 'calculator',
    name: 'Calculator',
    aliases: ['calculator', 'calc', 'calc.exe'],
    target: path.join(WIN_ROOT, 'System32', 'calc.exe'),
    launchType: 'exe'
  },
  {
    appId: 'paint',
    name: 'Paint',
    aliases: ['paint', 'mspaint', 'mspaint.exe', 'microsoft paint'],
    target: path.join(WIN_ROOT, 'System32', 'mspaint.exe'),
    launchType: 'exe'
  },
  {
    appId: 'file-explorer',
    name: 'File Explorer',
    aliases: ['file explorer', 'explorer', 'explorer.exe', 'windows explorer', 'files'],
    target: path.join(WIN_ROOT, 'explorer.exe'),
    launchType: 'exe'
  },
  {
    appId: 'snipping-tool',
    name: 'Snipping Tool',
    aliases: ['snipping tool', 'snippingtool', 'screenshot tool'],
    target: path.join(WIN_ROOT, 'System32', 'SnippingTool.exe'),
    launchType: 'exe'
  },
  {
    appId: 'task-manager',
    name: 'Task Manager',
    aliases: ['task manager', 'taskmgr', 'taskmgr.exe'],
    target: path.join(WIN_ROOT, 'System32', 'Taskmgr.exe'),
    launchType: 'exe'
  },
  {
    appId: 'microsoft-edge',
    name: 'Microsoft Edge',
    aliases: ['microsoft edge', 'edge', 'msedge', 'msedge.exe'],
    candidates: [
      'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
      'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe'
    ],
    launchType: 'exe'
  },
  {
    appId: 'google-chrome',
    name: 'Google Chrome',
    aliases: ['google chrome', 'chrome', 'chrome.exe'],
    candidates: [
      'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
      'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
      process.env.LOCALAPPDATA
        ? path.join(process.env.LOCALAPPDATA, 'Google\\Chrome\\Application\\chrome.exe')
        : ''
    ].filter(Boolean),
    launchType: 'exe'
  },
  {
    appId: 'vs-code',
    name: 'Visual Studio Code',
    aliases: ['vs code', 'vscode', 'visual studio code', 'code'],
    candidates: [
      process.env.LOCALAPPDATA
        ? path.join(process.env.LOCALAPPDATA, 'Programs\\Microsoft VS Code\\Code.exe')
        : '',
      'C:\\Program Files\\Microsoft VS Code\\Code.exe'
    ].filter(Boolean),
    launchType: 'exe'
  }
];

function normalizeAppKey(value) {
  return String(value || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function isBlockedAppName(name) {
  const norm = normalizeAppKey(name);
  return BLOCKED_APP_KEYWORDS.some((kw) => norm === kw || norm.includes(kw));
}

function scanStartMenuShortcuts() {
  const roots = [
    process.env.ProgramData
      ? path.join(process.env.ProgramData, 'Microsoft', 'Windows', 'Start Menu', 'Programs')
      : '',
    process.env.APPDATA
      ? path.join(process.env.APPDATA, 'Microsoft', 'Windows', 'Start Menu', 'Programs')
      : ''
  ].filter((dir) => dir && fs.existsSync(dir));

  const found = [];
  const walk = (dir, depth = 0) => {
    if (depth > 3) return;
    let entries = [];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const fullPath = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(fullPath, depth + 1);
      } else if (entry.isFile() && entry.name.toLowerCase().endsWith('.lnk')) {
        const displayName = entry.name.slice(0, -4).trim();
        if (!displayName || isBlockedAppName(displayName)) continue;
        found.push({
          appId: displayName.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, ''),
          name: displayName,
          aliases: [normalizeAppKey(displayName)],
          target: fullPath,
          launchType: 'shortcut'
        });
      }
    }
  };

  for (const r of roots) {
    walk(r, 0);
  }
  return found;
}

function listAvailableApps() {
  const items = [];
  for (const app of BUILTIN_WINDOWS_APPS) {
    const resolvedTarget =
      app.target && fs.existsSync(app.target)
        ? app.target
        : (app.candidates || []).find((c) => c && fs.existsSync(c)) || null;
    if (resolvedTarget) {
      items.push({
        appId: app.appId,
        name: app.name,
        aliases: app.aliases,
        target: resolvedTarget,
        launchType: app.launchType,
        source: 'builtin'
      });
    }
  }

  const startMenuApps = scanStartMenuShortcuts();
  const seenIds = new Set(items.map((i) => i.appId));
  for (const app of startMenuApps) {
    if (!seenIds.has(app.appId)) {
      seenIds.add(app.appId);
      items.push({ ...app, source: 'start_menu' });
    }
  }
  return items;
}

function resolveApplication(appName) {
  const cleanName = String(appName || '').trim();
  if (!cleanName) {
    return { ok: false, error: 'Application name is required.' };
  }
  if (isBlockedAppName(cleanName)) {
    return {
      ok: false,
      code: 'BLOCKED_APP',
      error: `Application "${cleanName}" is blocked for security reasons (unrestricted shell/admin utilities are not permitted).`
    };
  }

  const query = normalizeAppKey(cleanName);
  const available = listAvailableApps();

  // Exact match on appId, name, or aliases first
  const exact = available.find(
    (app) =>
      app.appId === query.replace(/\s+/g, '-') ||
      normalizeAppKey(app.name) === query ||
      app.aliases.some((alias) => normalizeAppKey(alias) === query)
  );
  if (exact) {
    return { ok: true, app: exact };
  }

  // Safe partial match (only if query >= 3 chars)
  if (query.length >= 3) {
    const partial = available.find(
      (app) =>
        normalizeAppKey(app.name).includes(query) ||
        app.aliases.some((alias) => normalizeAppKey(alias).includes(query))
    );
    if (partial) {
      return { ok: true, app: partial };
    }
  }

  return {
    ok: false,
    code: 'APP_NOT_FOUND',
    error: `Approved application "${cleanName}" was not found on this Windows device.`
  };
}

function launchResolvedApp(app) {
  return new Promise((resolve) => {
    if (process.platform !== 'win32') {
      resolve({ confirmed: false, error: 'Rulax Device Bridge requires Windows to launch desktop applications.' });
      return;
    }

    if (!app || !app.target || !fs.existsSync(app.target)) {
      resolve({ confirmed: false, error: `Executable or shortcut not found for "${app?.name || 'application'}".` });
      return;
    }

    if (app.launchType === 'shortcut') {
      const psScript = [
        "$ErrorActionPreference = 'Stop'",
        '$p = $env:RULAX_APP_TARGET',
        'if (-not $p -or -not (Test-Path -LiteralPath $p)) { throw "Shortcut not found" }',
        '$proc = Start-Process -FilePath $p -PassThru',
        'Write-Output $proc.Id'
      ].join('\n');
      const encoded = Buffer.from(psScript, 'utf16le').toString('base64');
      const child = spawn(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-OutputFormat', 'Text', '-EncodedCommand', encoded],
        {
          env: { ...process.env, RULAX_APP_TARGET: app.target },
          windowsHide: true,
          stdio: ['ignore', 'pipe', 'pipe']
        }
      );
      let stdout = '';
      let stderr = '';
      child.stdout.on('data', (d) => { stdout += d.toString(); });
      child.stderr.on('data', (d) => { stderr += d.toString(); });
      child.on('error', (err) => {
        resolve({ confirmed: false, error: err.message });
      });
      child.on('close', (code) => {
        if (code !== 0) {
          resolve({ confirmed: false, error: stderr.trim() || `Failed to open ${app.name} (exit ${code}).` });
          return;
        }
        const pid = Number(stdout.trim()) || null;
        resolve({
          confirmed: true,
          app: { appId: app.appId, name: app.name, target: app.target, pid }
        });
      });
      return;
    }

    let settled = false;
    const child = spawn(app.target, [], {
      detached: true,
      shell: false,
      stdio: 'ignore',
      windowsHide: false
    });

    child.on('error', (err) => {
      if (!settled) {
        settled = true;
        resolve({ confirmed: false, error: err.message });
      }
    });

    // Note: calc.exe / explorer.exe may exit immediately after handing off to Windows UWP/shell host,
    // which is still a successful launch if exit code === 0 and no spawn error occurred.
    child.on('exit', (code) => {
      if (!settled) {
        settled = true;
        if (code === 0 || code === null || code === 1) {
          resolve({
            confirmed: true,
            app: { appId: app.appId, name: app.name, target: app.target, pid: child.pid || null }
          });
        } else {
          resolve({ confirmed: false, error: `${app.name} exited with error code ${code}.` });
        }
      }
    });

    setTimeout(() => {
      if (!settled) {
        settled = true;
        child.unref();
        resolve({
          confirmed: true,
          app: { appId: app.appId, name: app.name, target: app.target, pid: child.pid || null }
        });
      }
    }, 300);
  });
}

module.exports = {
  listAvailableApps,
  resolveApplication,
  launchResolvedApp,
  isBlockedAppName,
  normalizeAppKey
};
