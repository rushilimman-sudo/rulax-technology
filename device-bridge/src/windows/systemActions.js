const fs = require('fs');
const path = require('path');
const os = require('os');
const { execFile } = require('child_process');
const { resolveApplication, launchResolvedApp } = require('./appCatalog');
const { resolveAuthorizedTarget, isSensitiveFilename } = require('./pathSecurity');

const AUDIO_COM_PREAMBLE = `
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;

[Guid("5CDF2C82-841E-4546-9722-0CF74078229A"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IAudioEndpointVolume {
    int RegisterControlChangeNotify(IntPtr pNotify);
    int UnregisterControlChangeNotify(IntPtr pNotify);
    int GetChannelCount(out uint pnChannelCount);
    int SetMasterVolumeLevel(float fLevelDB, ref Guid pguidEventContext);
    int SetMasterVolumeLevelScalar(float fLevel, ref Guid pguidEventContext);
    int GetMasterVolumeLevel(out float pfLevelDB);
    int GetMasterVolumeLevelScalar(out float pfLevel);
    int SetChannelVolumeLevel(uint nChannel, float fLevelDB, ref Guid pguidEventContext);
    int SetChannelVolumeLevelScalar(uint nChannel, float fLevel, ref Guid pguidEventContext);
    int GetChannelVolumeLevel(uint nChannel, out float pfLevelDB);
    int GetChannelVolumeLevelScalar(uint nChannel, out float pfLevel);
    int SetMute([MarshalAs(UnmanagedType.Bool)] bool bMute, ref Guid pguidEventContext);
    int GetMute([MarshalAs(UnmanagedType.Bool)] out bool pbMute);
}

[Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IMMDevice {
    int Activate(ref Guid iid, int dwClsCtx, IntPtr pActivationParams, [MarshalAs(UnmanagedType.IUnknown)] out object ppInterface);
}

[Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IMMDeviceEnumerator {
    int EnumAudioEndpoints(int dataFlow, int dwStateMask, out IntPtr ppDevices);
    int GetDefaultAudioEndpoint(int dataFlow, int role, out IMMDevice ppEndpoint);
}

[ComImport, Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")]
class MMDeviceEnumeratorComObject {}

public class RulaxAudioBridge {
    private static IAudioEndpointVolume GetVol() {
        var enumerator = (IMMDeviceEnumerator)(new MMDeviceEnumeratorComObject());
        IMMDevice dev;
        Marshal.ThrowExceptionForHR(enumerator.GetDefaultAudioEndpoint(0, 1, out dev));
        Guid iid = typeof(IAudioEndpointVolume).GUID;
        object volObj;
        Marshal.ThrowExceptionForHR(dev.Activate(ref iid, 23, IntPtr.Zero, out volObj));
        return (IAudioEndpointVolume)volObj;
    }
    public static string GetState() {
        var v = GetVol();
        float scalar; bool muted;
        Marshal.ThrowExceptionForHR(v.GetMasterVolumeLevelScalar(out scalar));
        Marshal.ThrowExceptionForHR(v.GetMute(out muted));
        return Math.Round(scalar * 100) + "|" + (muted ? "true" : "false");
    }
    public static string SetLevel(int percent) {
        int clamped = Math.Max(0, Math.Min(100, percent));
        var v = GetVol();
        Guid ctx = Guid.Empty;
        Marshal.ThrowExceptionForHR(v.SetMasterVolumeLevelScalar((float)(clamped / 100.0), ref ctx));
        return GetState();
    }
    public static string SetMuted(bool mute) {
        var v = GetVol();
        Guid ctx = Guid.Empty;
        Marshal.ThrowExceptionForHR(v.SetMute(mute, ref ctx));
        return GetState();
    }
}
"@
`;

const WIN32_NAV_PREAMBLE = `
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;

public class RulaxWinNav {
    [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
    [DllImport("user32.dll")] public static extern void keybd_event(byte bVk, byte bScan, uint dwFlags, UIntPtr dwExtraInfo);
    [DllImport("user32.dll")] public static extern void mouse_event(uint dwFlags, int dx, int dy, int dwData, UIntPtr dwExtraInfo);

    public const uint KEYEVENTF_KEYUP = 0x0002;
    public const uint MOUSEEVENTF_WHEEL = 0x0800;

    public static void TapKey(byte vk) {
        keybd_event(vk, 0, 0, UIntPtr.Zero);
        keybd_event(vk, 0, KEYEVENTF_KEYUP, UIntPtr.Zero);
    }

    public static void Combo2(byte mod, byte key) {
        keybd_event(mod, 0, 0, UIntPtr.Zero);
        keybd_event(key, 0, 0, UIntPtr.Zero);
        keybd_event(key, 0, KEYEVENTF_KEYUP, UIntPtr.Zero);
        keybd_event(mod, 0, KEYEVENTF_KEYUP, UIntPtr.Zero);
    }

    public static void Combo3(byte m1, byte m2, byte key) {
        keybd_event(m1, 0, 0, UIntPtr.Zero);
        keybd_event(m2, 0, 0, UIntPtr.Zero);
        keybd_event(key, 0, 0, UIntPtr.Zero);
        keybd_event(key, 0, KEYEVENTF_KEYUP, UIntPtr.Zero);
        keybd_event(m2, 0, KEYEVENTF_KEYUP, UIntPtr.Zero);
        keybd_event(m1, 0, KEYEVENTF_KEYUP, UIntPtr.Zero);
    }

    public static bool WindowCmd(int cmd) {
        IntPtr h = GetForegroundWindow();
        if (h == IntPtr.Zero) return false;
        return ShowWindow(h, cmd);
    }

    public static void Scroll(int delta) {
        mouse_event(MOUSEEVENTF_WHEEL, 0, 0, delta, UIntPtr.Zero);
    }
}
"@
`;

function runPowerShell(scriptText, envVars = {}, timeoutMs = 15000) {
  return new Promise((resolve, reject) => {
    if (process.platform !== 'win32') {
      reject(new Error('Windows PowerShell actions are only supported on Windows.'));
      return;
    }
    const useTempFile = scriptText.length > 2500;
    let tempScriptPath = null;
    let args;
    if (useTempFile) {
      tempScriptPath = path.join(os.tmpdir(), `rulax-ps-${process.pid}-${Date.now()}-${Math.random().toString(16).slice(2)}.ps1`);
      fs.writeFileSync(tempScriptPath, `\uFEFF${scriptText}`, { encoding: 'utf8', mode: 0o600 });
      args = ['-NoProfile', '-NonInteractive', '-InputFormat', 'None', '-ExecutionPolicy', 'Bypass', '-File', tempScriptPath];
    } else {
      const encoded = Buffer.from(scriptText, 'utf16le').toString('base64');
      args = ['-NoProfile', '-NonInteractive', '-InputFormat', 'None', '-ExecutionPolicy', 'Bypass', '-OutputFormat', 'Text', '-EncodedCommand', encoded];
    }
    const child = execFile(
      'powershell.exe',
      args,
      {
        env: { ...process.env, ...envVars },
        timeout: timeoutMs,
        windowsHide: true,
        maxBuffer: 1024 * 1024
      },
      (err, stdout, stderr) => {
        if (tempScriptPath) {
          try {
            fs.unlinkSync(tempScriptPath);
          } catch {}
        }
        if (err) {
          reject(new Error((stderr || err.message || 'PowerShell execution failed').trim()));
          return;
        }
        resolve(String(stdout || '').trim());
      }
    );
    child.stdin?.end();
  });
}

function validateWebsiteUrl(rawUrl) {
  const raw = String(rawUrl || '').trim();
  if (!raw) return { ok: false, error: 'Website URL is required.' };
  let parsed;
  try {
    parsed = new URL(raw);
  } catch {
    return { ok: false, error: 'Invalid website URL format.' };
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { ok: false, error: 'Only http:// and https:// websites can be opened.' };
  }
  const host = parsed.hostname.toLowerCase();
  if (host === '169.254.169.254' || host.endsWith('.internal')) {
    return { ok: false, error: 'Blocked internal metadata URL.' };
  }
  if ((host === '127.0.0.1' || host === 'localhost') && String(parsed.port || '') === String(process.env.RULAX_BRIDGE_PORT || 48795)) {
    return { ok: false, error: 'Cannot open the local bridge service URL in a browser.' };
  }
  return { ok: true, url: parsed.toString() };
}

async function openApp(args) {
  const resolved = resolveApplication(args.appName);
  if (!resolved.ok) {
    return { confirmed: false, error: resolved.error, code: resolved.code };
  }
  const launched = await launchResolvedApp(resolved.app);
  if (!launched.confirmed) {
    return { confirmed: false, error: launched.error };
  }
  return {
    confirmed: true,
    summary: `Opened ${launched.app.name} on your Windows device.`,
    data: { app: launched.app }
  };
}

async function openWebsite(args) {
  const check = validateWebsiteUrl(args.url);
  if (!check.ok) {
    return { confirmed: false, error: check.error };
  }
  const script = [
    "$ErrorActionPreference = 'Stop'",
    "$ProgressPreference = 'SilentlyContinue'",
    '$u = $env:RULAX_TARGET_URL',
    'if (-not $u) { throw "Missing URL" }',
    'Start-Process -FilePath $u',
    'Write-Output "OPENED"'
  ].join('\n');
  await runPowerShell(script, { RULAX_TARGET_URL: check.url });
  return {
    confirmed: true,
    summary: `Opened ${check.url} in your default browser.`,
    data: { url: check.url }
  };
}

async function findFiles(args, context) {
  const authorizedFolders = context.authorizedFolders || [];
  if (authorizedFolders.length === 0) {
    return {
      confirmed: false,
      code: 'NO_AUTHORIZED_FOLDERS',
      error: 'No folders are authorized yet. Add an authorized folder in Control Center -> Integrations & Folders.'
    };
  }

  const query = String(args.query || '').trim().toLowerCase();
  if (!query) {
    return { confirmed: false, error: 'Search query is required.' };
  }

  let searchRoots = authorizedFolders;
  if (args.folderPath) {
    const folderCheck = resolveAuthorizedTarget(args.folderPath, authorizedFolders, {
      mustExist: true,
      allowExecutable: true
    });
    if (!folderCheck.ok) {
      return { confirmed: false, code: folderCheck.code, error: folderCheck.error };
    }
    searchRoots = [folderCheck.resolved];
  }

  const maxResults = Math.min(Math.max(Number(args.maxResults) || 20, 1), 50);
  const matches = [];
  const skipDirs = new Set(['node_modules', '.git', '.ssh', '.venv', 'dist', 'build']);

  const walk = (dir, depth = 0) => {
    if (depth > 5 || matches.length >= maxResults) return;
    let entries = [];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (matches.length >= maxResults) break;
      if (entry.isDirectory()) {
        if (skipDirs.has(entry.name.toLowerCase())) continue;
        walk(path.join(dir, entry.name), depth + 1);
      } else if (entry.isFile()) {
        const fullPath = path.join(dir, entry.name);
        if (isSensitiveFilename(fullPath)) continue;
        if (entry.name.toLowerCase().includes(query)) {
          try {
            const stat = fs.statSync(fullPath);
            matches.push({
              name: entry.name,
              path: fullPath,
              sizeBytes: stat.size,
              modifiedAt: stat.mtime.toISOString()
            });
          } catch {
            // Skip unreadable entry
          }
        }
      }
    }
  };

  for (const root of searchRoots) {
    walk(root, 0);
  }

  return {
    confirmed: true,
    summary: `Found ${matches.length} authorized file(s) matching "${args.query}".`,
    data: { query: args.query, files: matches, searchedRoots: searchRoots }
  };
}

async function openFile(args, context) {
  const check = resolveAuthorizedTarget(args.filePath, context.authorizedFolders || [], {
    mustExist: true,
    allowExecutable: false
  });
  if (!check.ok) {
    return { confirmed: false, code: check.code, error: check.error };
  }
  const stat = fs.statSync(check.resolved);
  if (!stat.isFile()) {
    return { confirmed: false, error: 'Target path is not a file.' };
  }
  const script = [
    "$ErrorActionPreference = 'Stop'",
    "$ProgressPreference = 'SilentlyContinue'",
    '$f = $env:RULAX_TARGET_FILE',
    'if (-not $f -or -not (Test-Path -LiteralPath $f)) { throw "File not found" }',
    'Start-Process -FilePath $f',
    'Write-Output "OPENED"'
  ].join('\n');
  await runPowerShell(script, { RULAX_TARGET_FILE: check.resolved });
  return {
    confirmed: true,
    summary: `Opened file "${path.basename(check.resolved)}".`,
    data: { filePath: check.resolved, fileName: path.basename(check.resolved) }
  };
}

async function getSystemInfo() {
  const totalMemGb = Number((os.totalmem() / (1024 ** 3)).toFixed(2));
  const freeMemGb = Number((os.freemem() / (1024 ** 3)).toFixed(2));
  const usedMemGb = Number((totalMemGb - freeMemGb).toFixed(2));
  const cpus = os.cpus() || [];

  let osDetails = {
    caption: `${os.type()} ${os.release()}`,
    version: os.release(),
    architecture: os.arch()
  };
  let disks = [];

  if (process.platform === 'win32') {
    const script = [
      "$ErrorActionPreference = 'Stop'",
      "$ProgressPreference = 'SilentlyContinue'",
      '$osInfo = Get-CimInstance Win32_OperatingSystem | Select-Object Caption, Version, BuildNumber, OSArchitecture',
      '$diskInfo = Get-CimInstance Win32_LogicalDisk -Filter "DriveType=3" | Select-Object DeviceID, VolumeName, @{N="FreeGB";E={[math]::Round($_.FreeSpace/1GB,2)}}, @{N="TotalGB";E={[math]::Round($_.Size/1GB,2)}}',
      '@{ os = $osInfo; disks = @($diskInfo) } | ConvertTo-Json -Depth 4 -Compress'
    ].join('\n');
    try {
      const raw = await runPowerShell(script);
      const parsed = JSON.parse(raw);
      if (parsed?.os) {
        osDetails = {
          caption: parsed.os.Caption || osDetails.caption,
          version: parsed.os.Version || osDetails.version,
          buildNumber: parsed.os.BuildNumber || '',
          architecture: parsed.os.OSArchitecture || osDetails.architecture
        };
      }
      if (Array.isArray(parsed?.disks)) {
        disks = parsed.disks;
      }
    } catch {
      // Fall back to Node os metadata
    }
  }

  const uptimeHours = Number((os.uptime() / 3600).toFixed(1));
  return {
    confirmed: true,
    summary: `${osDetails.caption} on ${os.hostname()} (${usedMemGb}/${totalMemGb} GB RAM used).`,
    data: {
      hostname: os.hostname(),
      platform: process.platform,
      os: osDetails,
      cpuModel: cpus[0]?.model || 'Unknown CPU',
      cpuCores: cpus.length,
      memory: { totalGb: totalMemGb, freeGb: freeMemGb, usedGb: usedMemGb },
      uptimeHours,
      disks
    }
  };
}

function mapBatteryStatusCode(code) {
  const map = {
    1: 'Discharging',
    2: 'AC Power / Connected',
    3: 'Fully Charged',
    4: 'Low',
    5: 'Critical',
    6: 'Charging',
    7: 'Charging and High',
    8: 'Charging and Low',
    9: 'Charging and Critical'
  };
  return map[Number(code)] || 'Unknown';
}

async function getBatteryStatus() {
  if (process.platform !== 'win32') {
    return { confirmed: false, error: 'Battery inspection requires Windows.' };
  }
  const script = [
    "$ErrorActionPreference = 'Stop'",
    "$ProgressPreference = 'SilentlyContinue'",
    '$bat = @(Get-CimInstance Win32_Battery | Select-Object Name, EstimatedChargeRemaining, BatteryStatus, EstimatedRunTime)',
    '@{ batteries = $bat } | ConvertTo-Json -Depth 4 -Compress'
  ].join('\n');
  const raw = await runPowerShell(script);
  const parsed = JSON.parse(raw || '{}');
  const list = Array.isArray(parsed.batteries) ? parsed.batteries : [];
  if (list.length === 0) {
    return {
      confirmed: true,
      summary: 'No battery detected — this Windows computer appears to be running on AC desktop power.',
      data: { hasBattery: false, batteries: [] }
    };
  }
  const primary = list[0];
  const charge = Number(primary.EstimatedChargeRemaining);
  const statusText = mapBatteryStatusCode(primary.BatteryStatus);
  const runtimeMins =
    Number(primary.EstimatedRunTime) && Number(primary.EstimatedRunTime) < 100000
      ? Number(primary.EstimatedRunTime)
      : null;

  return {
    confirmed: true,
    summary: `Battery is at ${charge}% (${statusText})${runtimeMins ? `, about ${runtimeMins} minutes remaining` : ''}.`,
    data: {
      hasBattery: true,
      chargePercent: charge,
      status: statusText,
      statusCode: Number(primary.BatteryStatus),
      estimatedRuntimeMinutes: runtimeMins
    }
  };
}

function parseAudioState(raw) {
  const [volStr, muteStr] = String(raw || '').trim().split('|');
  const volumePercent = Number(volStr);
  if (!Number.isFinite(volumePercent)) {
    throw new Error('Could not read Windows audio volume.');
  }
  return { volumePercent, muted: muteStr === 'true' };
}

async function controlVolume(args) {
  const action = args.action || 'get';
  if (action === 'get') {
    const raw = await runPowerShell(`${AUDIO_COM_PREAMBLE}\n[RulaxAudioBridge]::GetState()`);
    const state = parseAudioState(raw);
    return {
      confirmed: true,
      summary: `System volume is ${state.volumePercent}%${state.muted ? ' (muted)' : ''}.`,
      data: state
    };
  }

  if (action === 'mute' || action === 'unmute') {
    const muteBool = action === 'mute' ? '$true' : '$false';
    const raw = await runPowerShell(`${AUDIO_COM_PREAMBLE}\n[RulaxAudioBridge]::SetMuted(${muteBool})`);
    const state = parseAudioState(raw);
    return {
      confirmed: true,
      summary: state.muted ? `Muted system audio (volume ${state.volumePercent}%).` : `Unmuted system audio (volume ${state.volumePercent}%).`,
      data: state
    };
  }

  if (action === 'set') {
    const level = Math.round(Number(args.level));
    if (!Number.isFinite(level) || level < 0 || level > 100) {
      return { confirmed: false, error: 'Volume level must be between 0 and 100.' };
    }
    const raw = await runPowerShell(
      `${AUDIO_COM_PREAMBLE}\n[RulaxAudioBridge]::SetLevel([int]$env:RULAX_VOL_LEVEL)`,
      { RULAX_VOL_LEVEL: String(level) }
    );
    const state = parseAudioState(raw);
    return {
      confirmed: true,
      summary: `Set system volume to ${state.volumePercent}%.`,
      data: state
    };
  }

  if (action === 'up' || action === 'down') {
    const step = Math.min(Math.max(Math.round(Number(args.step) || 10), 1), 50);
    const currentRaw = await runPowerShell(`${AUDIO_COM_PREAMBLE}\n[RulaxAudioBridge]::GetState()`);
    const current = parseAudioState(currentRaw);
    const target = action === 'up'
      ? Math.min(100, current.volumePercent + step)
      : Math.max(0, current.volumePercent - step);
    const raw = await runPowerShell(
      `${AUDIO_COM_PREAMBLE}\n[RulaxAudioBridge]::SetLevel([int]$env:RULAX_VOL_LEVEL)`,
      { RULAX_VOL_LEVEL: String(target) }
    );
    const state = parseAudioState(raw);
    return {
      confirmed: true,
      summary: `${action === 'up' ? 'Increased' : 'Decreased'} volume to ${state.volumePercent}%.`,
      data: state
    };
  }

  return { confirmed: false, error: `Unsupported volume action "${action}".` };
}

async function navigateComputer(args, context) {
  const command = args.command;
  if (command === 'open_authorized_folder') {
    const folders = context.authorizedFolders || [];
    const targetFolder = args.folderPath || folders[0];
    if (!targetFolder) {
      return {
        confirmed: false,
        code: 'NO_AUTHORIZED_FOLDERS',
        error: 'No authorized folders configured to open.'
      };
    }
    const check = resolveAuthorizedTarget(targetFolder, folders, { mustExist: true, allowExecutable: true });
    if (!check.ok) {
      return { confirmed: false, code: check.code, error: check.error };
    }
    const script = [
      "$ErrorActionPreference = 'Stop'",
      "$ProgressPreference = 'SilentlyContinue'",
      '$dir = $env:RULAX_TARGET_DIR',
      'Start-Process -FilePath "explorer.exe" -ArgumentList @($dir)',
      'Write-Output "OPENED"'
    ].join('\n');
    await runPowerShell(script, { RULAX_TARGET_DIR: check.resolved });
    return {
      confirmed: true,
      summary: `Opened folder "${path.basename(check.resolved)}" in File Explorer.`,
      data: { command, folderPath: check.resolved }
    };
  }

  const commandScripts = {
    show_desktop: '[RulaxWinNav]::Combo2(0x5B, 0x44); "OK"',
    switch_window: '[RulaxWinNav]::Combo2(0x12, 0x09); "OK"',
    minimize_window: '[void][RulaxWinNav]::WindowCmd(6); "OK"',
    maximize_window: '[void][RulaxWinNav]::WindowCmd(3); "OK"',
    restore_window: '[void][RulaxWinNav]::WindowCmd(9); "OK"',
    scroll_down: '[RulaxWinNav]::Scroll(-360); "OK"',
    scroll_up: '[RulaxWinNav]::Scroll(360); "OK"',
    back: '[RulaxWinNav]::TapKey(0xA6); "OK"',
    forward: '[RulaxWinNav]::TapKey(0xA7); "OK"',
    next_desktop: '[RulaxWinNav]::Combo3(0x5B, 0x11, 0x27); "OK"',
    prev_desktop: '[RulaxWinNav]::Combo3(0x5B, 0x11, 0x25); "OK"',
    media_play_pause: '[RulaxWinNav]::TapKey(0xB3); "OK"',
    media_next: '[RulaxWinNav]::TapKey(0xB0); "OK"',
    media_prev: '[RulaxWinNav]::TapKey(0xB1); "OK"'
  };

  const snippet = commandScripts[command];
  if (!snippet) {
    return { confirmed: false, error: `Unsupported navigation command "${command}".` };
  }

  await runPowerShell(`${WIN32_NAV_PREAMBLE}\n${snippet}`);
  return {
    confirmed: true,
    summary: `Executed navigation command "${command.replace(/_/g, ' ')}".`,
    data: { command }
  };
}

// =========================================================================
// SENSITIVE WINDOWS ACTIONS (Only executed after explicit user approval)
// =========================================================================
async function modifyAuthorizedFile(args, context) {
  const mode = args.mode || 'write';
  const check = resolveAuthorizedTarget(args.filePath, context.authorizedFolders || [], {
    mustExist: mode === 'append',
    allowExecutable: false
  });
  if (!check.ok) {
    return { confirmed: false, code: check.code, error: check.error };
  }

  const parent = path.dirname(check.resolved);
  if (!fs.existsSync(parent)) {
    fs.mkdirSync(parent, { recursive: true });
  }

  const content = String(args.content ?? '');
  if (mode === 'append') {
    fs.appendFileSync(check.resolved, content, 'utf8');
  } else {
    fs.writeFileSync(check.resolved, content, 'utf8');
  }

  return {
    confirmed: true,
    summary: `${mode === 'append' ? 'Appended to' : 'Saved'} file "${path.basename(check.resolved)}".`,
    data: { filePath: check.resolved, mode, bytes: Buffer.byteLength(content, 'utf8') }
  };
}

async function deleteAuthorizedFile(args, context) {
  const check = resolveAuthorizedTarget(args.filePath, context.authorizedFolders || [], {
    mustExist: true,
    allowExecutable: true
  });
  if (!check.ok) {
    return { confirmed: false, code: check.code, error: check.error };
  }
  const stat = fs.statSync(check.resolved);
  if (!stat.isFile()) {
    return { confirmed: false, error: 'Only individual files can be deleted (directories are protected).' };
  }

  if (process.platform === 'win32' && !args.permanent) {
    const script = [
      "$ErrorActionPreference = 'Stop'",
      "$ProgressPreference = 'SilentlyContinue'",
      'Add-Type -AssemblyName Microsoft.VisualBasic',
      '$f = $env:RULAX_DELETE_FILE',
      '[Microsoft.VisualBasic.FileIO.FileSystem]::DeleteFile($f, "OnlyErrorDialogs", "SendToRecycleBin")',
      'Write-Output "RECYCLED"'
    ].join('\n');
    await runPowerShell(script, { RULAX_DELETE_FILE: check.resolved });
    return {
      confirmed: true,
      summary: `Moved "${path.basename(check.resolved)}" to the Windows Recycle Bin.`,
      data: { filePath: check.resolved, recycled: true }
    };
  }

  fs.unlinkSync(check.resolved);
  return {
    confirmed: true,
    summary: `Permanently deleted "${path.basename(check.resolved)}".`,
    data: { filePath: check.resolved, recycled: false }
  };
}

async function changeSystemSetting(args) {
  const setting = args.setting;
  const settingsUriMap = {
    open_settings_display: 'ms-settings:display',
    open_settings_sound: 'ms-settings:sound',
    open_settings_bluetooth: 'ms-settings:bluetooth',
    open_settings_network: 'ms-settings:network',
    open_settings_windowsupdate: 'ms-settings:windowsupdate'
  };

  if (settingsUriMap[setting]) {
    const script = [
      "$ErrorActionPreference = 'Stop'",
      "$ProgressPreference = 'SilentlyContinue'",
      '$uri = $env:RULAX_SETTINGS_URI',
      'Start-Process -FilePath $uri',
      'Write-Output "OPENED"'
    ].join('\n');
    await runPowerShell(script, { RULAX_SETTINGS_URI: settingsUriMap[setting] });
    return {
      confirmed: true,
      summary: `Opened Windows Settings (${setting.replace('open_settings_', '')}).`,
      data: { setting, uri: settingsUriMap[setting] }
    };
  }

  if (setting === 'lock_screen') {
    await new Promise((resolve, reject) => {
      execFile('rundll32.exe', ['user32.dll,LockWorkStation'], (err) => {
        if (err) reject(err);
        else resolve();
      });
    });
    return {
      confirmed: true,
      summary: 'Locked your Windows workstation.',
      data: { setting }
    };
  }

  if (setting === 'dark_mode_on' || setting === 'dark_mode_off') {
    const lightVal = setting === 'dark_mode_off' ? '1' : '0';
    const script = [
      "$ErrorActionPreference = 'Stop'",
      "$ProgressPreference = 'SilentlyContinue'",
      '$v = [int]$env:RULAX_LIGHT_THEME',
      '$reg = "HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Themes\\Personalize"',
      'Set-ItemProperty -Path $reg -Name "AppsUseLightTheme" -Value $v -Type DWord',
      'Set-ItemProperty -Path $reg -Name "SystemUsesLightTheme" -Value $v -Type DWord',
      'Write-Output "UPDATED"'
    ].join('\n');
    await runPowerShell(script, { RULAX_LIGHT_THEME: lightVal });
    return {
      confirmed: true,
      summary: `Switched Windows theme to ${setting === 'dark_mode_on' ? 'Dark' : 'Light'} mode.`,
      data: { setting, lightThemeValue: Number(lightVal) }
    };
  }

  return { confirmed: false, error: `Unsupported system setting "${setting}".` };
}

async function installSoftware(args) {
  const pkgId = String(args.packageId || '').trim();
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]{1,100}$/.test(pkgId)) {
    return { confirmed: false, error: 'Invalid package identifier format. Use an exact Winget package ID (e.g., VideoLAN.VLC).' };
  }
  return new Promise((resolve) => {
    execFile(
      'winget.exe',
      ['install', '--id', pkgId, '--exact', '--accept-source-agreements', '--accept-package-agreements'],
      { timeout: 120000, windowsHide: false, maxBuffer: 2 * 1024 * 1024 },
      (err, stdout, stderr) => {
        if (err) {
          resolve({
            confirmed: false,
            error: (stderr || stdout || err.message || 'Software installation did not complete.').trim().slice(0, 400)
          });
          return;
        }
        resolve({
          confirmed: true,
          summary: `Installed software package "${pkgId}" via Windows Package Manager.`,
          data: { packageId: pkgId, output: String(stdout || '').trim().slice(0, 500) }
        });
      }
    );
  });
}

module.exports = {
  runPowerShell,
  openApp,
  openWebsite,
  findFiles,
  openFile,
  getSystemInfo,
  getBatteryStatus,
  controlVolume,
  navigateComputer,
  modifyAuthorizedFile,
  deleteAuthorizedFile,
  changeSystemSetting,
  installSoftware,
  validateWebsiteUrl
};
