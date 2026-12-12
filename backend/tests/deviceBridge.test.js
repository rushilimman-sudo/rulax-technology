const { describe, it, before, after, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { execFileSync } = require('node:child_process');

const tempBridgeDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rulax-e2e-bridge-'));
const tempFilesDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rulax-e2e-files-'));
process.env.RULAX_BRIDGE_DATA_DIR = tempBridgeDir;

const app = require('../src/app');
const env = require('../src/config/env');
const ActionStore = require('../src/services/actionSystem/actionStore');
const MemoryEngine = require('../src/engines/memoryEngine');
const IntegrationEngine = require('../src/engines/integrationEngine');
const DeviceBridgeClient = require('../src/services/deviceBridgeClient');
const { issueNewPairingCode } = require('../../device-bridge/src/config');
const { startBridgeServer } = require('../../device-bridge/src/server');

describe('Rulax AI <-> Rulax Device Bridge End-to-End Real Windows Control', () => {
  let apiServer;
  let apiBaseUrl;
  let bridgeServer;
  let bridgePort;
  let bridgeUrl;
  let authToken;
  const spawnedPids = [];
  const originalFetch = global.fetch;
  const originalGeminiKey = env.geminiApiKey;

  before(async () => {
    ActionStore._enableMemoryOnlyForTests(true);
    MemoryEngine._enableMemoryOnlyForTests(true);
    IntegrationEngine._enableMemoryOnlyForTests(true);
    DeviceBridgeClient._enableMemoryOnlyForTests(true);

    fs.writeFileSync(path.join(tempFilesDir, 'notes.txt'), 'Initial Rulax real file\n', 'utf8');
    fs.writeFileSync(path.join(tempFilesDir, '.env'), 'TOP_SECRET=do_not_expose\n', 'utf8');

    const startedBridge = await startBridgeServer({ port: 0 });
    bridgeServer = startedBridge.server;
    bridgePort = startedBridge.port;
    bridgeUrl = `http://127.0.0.1:${bridgePort}`;

    await new Promise((resolve) => {
      apiServer = http.createServer(app);
      apiServer.listen(0, () => {
        const addr = apiServer.address();
        apiBaseUrl = `http://127.0.0.1:${addr.port}`;
        resolve();
      });
    });

    const regRes = await originalFetch(`${apiBaseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Jarvis Tester',
        email: `device.e2e.${Date.now()}@rulax.tech`,
        password: 'Password123!'
      })
    });
    const regJson = await regRes.json();
    assert.equal(regRes.status, 201);
    authToken = regJson.token;
  });

  afterEach(() => {
    global.fetch = originalFetch;
    env.geminiApiKey = originalGeminiKey;
  });

  after(async () => {
    for (const pid of spawnedPids) {
      try {
        process.kill(pid);
      } catch {
        // Process already exited
      }
    }
    ActionStore._enableMemoryOnlyForTests(false);
    MemoryEngine._enableMemoryOnlyForTests(false);
    IntegrationEngine._enableMemoryOnlyForTests(false);
    DeviceBridgeClient._enableMemoryOnlyForTests(false);

    if (bridgeServer) {
      await new Promise((resolve) => bridgeServer.close(() => resolve()));
    }
    if (apiServer) {
      await new Promise((resolve) => apiServer.close(() => resolve()));
    }
    fs.rmSync(tempBridgeDir, { recursive: true, force: true });
    fs.rmSync(tempFilesDir, { recursive: true, force: true });
  });

  it('pairs securely without exposing bridge credentials, then launches Notepad after approval and autonomously thereafter', async () => {
    const issued = issueNewPairingCode();

    const pairRes = await originalFetch(`${apiBaseUrl}/api/device/pair`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${authToken}`
      },
      body: JSON.stringify({
        pairingCode: issued.pairingCode,
        bridgeUrl
      })
    });
    const pairJson = await pairRes.json();
    assert.equal(pairRes.status, 200);
    assert.equal(pairJson.success, true);
    assert.equal(pairJson.device.connected, true);
    assert.equal(pairJson.device.paired, true);
    assert.equal(pairJson.device.deviceToken, undefined);
    assert.equal(pairJson.device.hmacKey, undefined);

    // Verify Gemini -> ActionManager -> Device Bridge -> Permission Card -> Real Windows Notepad launch
    env.geminiApiKey = 'test_gemini_key';
    let round = 0;
    global.fetch = async (url, options = {}) => {
      if (String(url).startsWith('https://generativelanguage.googleapis.com/')) {
        round += 1;
        if (round === 1 || round === 3) {
          return new Response(
            JSON.stringify({
              candidates: [
                {
                  content: {
                    parts: [{ functionCall: { name: 'device_open_app', args: { appName: 'Notepad' } } }]
                  }
                }
              ]
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        return new Response(
          JSON.stringify({
            candidates: [
              {
                content: {
                  parts: [
                    {
                      text:
                        round === 2
                          ? 'Opening Notepad requires your approval first.'
                          : 'I opened Notepad on your Windows computer.'
                    }
                  ]
                }
              }
            ]
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return originalFetch(url, options);
    };

    // First ask: Notepad is not yet approved -> pauses for permission
    const chat1 = await originalFetch(`${apiBaseUrl}/api/ai/chat`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${authToken}`
      },
      body: JSON.stringify({ prompt: 'Open Notepad' })
    });
    const chat1Json = await chat1.json();
    assert.equal(chat1.status, 200);
    assert.equal(chat1Json.pendingActions.length, 1);
    assert.equal(chat1Json.pendingActions[0].toolName, 'device_open_app');

    // Approve & remember for future
    const approveRes = await originalFetch(
      `${apiBaseUrl}/api/actions/pending/${chat1Json.pendingActions[0].id}/approve`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`
        },
        body: JSON.stringify({ approveAppForFuture: true })
      }
    );
    const approveJson = await approveRes.json();
    assert.equal(approveRes.status, 200);
    assert.equal(approveJson.confirmed, true);
    assert.equal(approveJson.receipt.data.app.appId, 'notepad');
    if (approveJson.receipt.data.app.pid) {
      spawnedPids.push(approveJson.receipt.data.app.pid);
    }

    // Verify Notepad is actually running on Windows
    const runningCheck = execFileSync('tasklist', ['/FI', 'IMAGENAME eq notepad.exe'], { encoding: 'utf8' });
    assert.match(runningCheck.toLowerCase(), /notepad\.exe/);

    // Second ask: Notepad is now approved -> launches autonomously
    const chat2 = await originalFetch(`${apiBaseUrl}/api/ai/chat`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${authToken}`
      },
      body: JSON.stringify({ prompt: 'Open Notepad again' })
    });
    const chat2Json = await chat2.json();
    assert.equal(chat2.status, 200);
    assert.equal(chat2Json.pendingActions.length, 0);
    assert.equal(chat2Json.actions.length, 1);
    assert.equal(chat2Json.actions[0].confirmed, true);
    assert.equal(chat2Json.actions[0].autonomous, true);
    if (chat2Json.actions[0].receipt?.data?.app?.pid) {
      spawnedPids.push(chat2Json.actions[0].receipt.data.app.pid);
    }
  });

  it('executes real Windows system info, battery, volume, authorized files, and sensitive approval gates', async () => {
    // System info
    const sysRes = await originalFetch(`${apiBaseUrl}/api/actions/execute`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${authToken}`
      },
      body: JSON.stringify({ toolName: 'device_system_info', args: {} })
    });
    const sysJson = await sysRes.json();
    assert.equal(sysRes.status, 200);
    assert.equal(sysJson.confirmed, true);
    assert.ok(sysJson.receipt.data.hostname);

    // Battery status
    const batRes = await originalFetch(`${apiBaseUrl}/api/actions/execute`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${authToken}`
      },
      body: JSON.stringify({ toolName: 'device_battery_status', args: {} })
    });
    const batJson = await batRes.json();
    assert.equal(batRes.status, 200);
    assert.equal(batJson.confirmed, true);

    // Volume get + restore safely (read current, set same level to verify real write without altering user volume)
    const volGetRes = await originalFetch(`${apiBaseUrl}/api/actions/execute`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${authToken}`
      },
      body: JSON.stringify({ toolName: 'device_volume', args: { action: 'get' } })
    });
    const volGetJson = await volGetRes.json();
    assert.equal(volGetRes.status, 200);
    const originalLevel = volGetJson.receipt.data.volumePercent;

    const volSetRes = await originalFetch(`${apiBaseUrl}/api/actions/execute`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${authToken}`
      },
      body: JSON.stringify({ toolName: 'device_volume', args: { action: 'set', level: originalLevel } })
    });
    const volSetJson = await volSetRes.json();
    assert.equal(volSetRes.status, 200);
    assert.equal(volSetJson.confirmed, true);
    assert.equal(volSetJson.receipt.data.volumePercent, originalLevel);

    // Authorize temp folder and test find_files + sensitive modify_file / delete_file
    const authFolderRes = await originalFetch(`${apiBaseUrl}/api/capabilities/folders`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${authToken}`
      },
      body: JSON.stringify({ folderPath: tempFilesDir })
    });
    assert.equal(authFolderRes.status, 200);

    const findRes = await originalFetch(`${apiBaseUrl}/api/actions/execute`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${authToken}`
      },
      body: JSON.stringify({ toolName: 'device_find_files', args: { query: 'notes' } })
    });
    const findJson = await findRes.json();
    assert.equal(findRes.status, 200);
    assert.ok(findJson.receipt.data.files.some((f) => f.name === 'notes.txt'));

    // Sensitive modify_file must pause for explicit approval
    const targetFile = path.join(tempFilesDir, 'notes.txt');
    const modReq = await originalFetch(`${apiBaseUrl}/api/actions/execute`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${authToken}`
      },
      body: JSON.stringify({
        toolName: 'device_modify_file',
        args: { filePath: targetFile, mode: 'append', content: 'Approved line\n' }
      })
    });
    const modJson = await modReq.json();
    assert.equal(modReq.status, 202);
    assert.equal(modJson.status, 'pending_approval');

    const modApprove = await originalFetch(
      `${apiBaseUrl}/api/actions/pending/${modJson.pendingAction.id}/approve`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`
        },
        body: JSON.stringify({})
      }
    );
    const modApproveJson = await modApprove.json();
    assert.equal(modApprove.status, 200);
    assert.equal(modApproveJson.confirmed, true);
    assert.match(fs.readFileSync(targetFile, 'utf8'), /Approved line/);

    // Sensitive delete_file denied -> file remains untouched
    const delReq = await originalFetch(`${apiBaseUrl}/api/actions/execute`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${authToken}`
      },
      body: JSON.stringify({
        toolName: 'device_delete_file',
        args: { filePath: targetFile }
      })
    });
    const delJson = await delReq.json();
    assert.equal(delReq.status, 202);

    const delDeny = await originalFetch(
      `${apiBaseUrl}/api/actions/pending/${delJson.pendingAction.id}/deny`,
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${authToken}` }
      }
    );
    assert.equal(delDeny.status, 200);
    assert.equal(fs.existsSync(targetFile), true);
  });

  it('handles disconnected bridge honestly and reconnects safely when bridge restarts', async () => {
    // Shut down bridge
    await new Promise((resolve) => bridgeServer.close(() => resolve()));
    bridgeServer = null;

    const statusDownRes = await originalFetch(`${apiBaseUrl}/api/device/status`, {
      headers: { Authorization: `Bearer ${authToken}` }
    });
    const statusDownJson = await statusDownRes.json();
    assert.equal(statusDownRes.status, 200);
    assert.equal(statusDownJson.device.paired, true);
    assert.equal(statusDownJson.device.connected, false);

    // Attempting an action while disconnected must be denied/failed honestly
    const offlineExec = await originalFetch(`${apiBaseUrl}/api/actions/execute`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${authToken}`
      },
      body: JSON.stringify({ toolName: 'device_battery_status', args: {} })
    });
    assert.equal(offlineExec.status, 403);
    const offlineJson = await offlineExec.json();
    assert.match(offlineJson.message, /disconnected/i);

    // Restart bridge on same port -> reconnects safely using persisted credentials
    const restarted = await startBridgeServer({ port: bridgePort });
    bridgeServer = restarted.server;

    const reconRes = await originalFetch(`${apiBaseUrl}/api/device/reconnect`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${authToken}` }
    });
    const reconJson = await reconRes.json();
    assert.equal(reconRes.status, 200);
    assert.equal(reconJson.device.connected, true);
  });

  it('exposes real Windows Bluetooth status, AI bluetooth tool-calling, and sensitive pairing approval gates', async () => {
    // 1. Direct authenticated Bluetooth status endpoint
    const btRes = await originalFetch(`${apiBaseUrl}/api/device/bluetooth/status`, {
      headers: { Authorization: `Bearer ${authToken}` }
    });
    const btJson = await btRes.json();
    assert.equal(btRes.status, 200);
    assert.equal(btJson.success, true);
    assert.equal(btJson.confirmed, true);
    assert.equal(typeof btJson.available, 'boolean');
    assert.ok(Array.isArray(btJson.devices));

    // 2. AI autonomous Bluetooth status tool-calling via Gemini
    env.geminiApiKey = 'test_gemini_key';
    let round = 0;
    global.fetch = async (url, options = {}) => {
      if (String(url).startsWith('https://generativelanguage.googleapis.com/')) {
        round += 1;
        if (round === 1) {
          return new Response(
            JSON.stringify({
              candidates: [
                {
                  content: {
                    parts: [{ functionCall: { name: 'device_bluetooth_status', args: {} } }]
                  }
                }
              ]
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        return new Response(
          JSON.stringify({
            candidates: [
              {
                content: {
                  parts: [{ text: 'I checked your Windows Bluetooth status.' }]
                }
              }
            ]
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return originalFetch(url, options);
    };

    const aiBtRes = await originalFetch(`${apiBaseUrl}/api/ai/chat`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${authToken}`
      },
      body: JSON.stringify({ prompt: 'Check my Bluetooth devices' })
    });
    const aiBtJson = await aiBtRes.json();
    assert.equal(aiBtRes.status, 200);
    assert.equal(aiBtJson.actions.length, 1);
    assert.equal(aiBtJson.actions[0].toolName, 'device_bluetooth_status');
    assert.equal(aiBtJson.actions[0].confirmed, true);
    assert.ok(Array.isArray(aiBtJson.actions[0].receipt.data.devices));

    // 3. Sensitive device_bluetooth_pair must pause for explicit user approval
    const pairReq = await originalFetch(`${apiBaseUrl}/api/actions/execute`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${authToken}`
      },
      body: JSON.stringify({
        toolName: 'device_bluetooth_pair',
        args: { action: 'pair', device: 'NonExistentTestSpeaker' }
      })
    });
    const pairReqJson = await pairReq.json();
    assert.equal(pairReq.status, 202);
    assert.equal(pairReqJson.status, 'pending_approval');

    const denyRes = await originalFetch(
      `${apiBaseUrl}/api/actions/pending/${pairReqJson.pendingAction.id}/deny`,
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${authToken}` }
      }
    );
    assert.equal(denyRes.status, 200);
  });
});
