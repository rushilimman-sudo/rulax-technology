const { describe, it, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');

const tempDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rulax-bridge-test-'));
const tempAuthFolder = fs.mkdtempSync(path.join(os.tmpdir(), 'rulax-bridge-files-'));
process.env.RULAX_BRIDGE_DATA_DIR = tempDataDir;

const { issueNewPairingCode } = require('../src/config');
const { computeSignature } = require('../src/security');
const { startBridgeServer } = require('../src/server');

describe('Rulax Device Bridge Security & Windows Actions', () => {
  let server;
  let baseUrl;
  let creds;

  function signedHeaders(method, reqPath, bodyObj = null) {
    const rawBody = bodyObj ? JSON.stringify(bodyObj) : '';
    const timestamp = String(Date.now());
    const nonce = crypto.randomBytes(12).toString('hex');
    const signature = computeSignature({
      method,
      path: reqPath,
      timestamp,
      nonce,
      rawBody,
      hmacKey: creds.hmacKey
    });
    return {
      rawBody,
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${creds.deviceToken}`,
        'X-Rulax-Device-Id': creds.deviceId,
        'X-Rulax-Timestamp': timestamp,
        'X-Rulax-Nonce': nonce,
        'X-Rulax-Signature': signature
      }
    };
  }

  before(async () => {
    fs.writeFileSync(path.join(tempAuthFolder, 'hello.txt'), 'Rulax bridge test note\n', 'utf8');
    fs.writeFileSync(path.join(tempAuthFolder, '.env'), 'SECRET=123\n', 'utf8');
    fs.writeFileSync(path.join(tempAuthFolder, 'script.bat'), '@echo off\n', 'utf8');

    const started = await startBridgeServer({ port: 0 });
    server = started.server;
    baseUrl = `http://127.0.0.1:${started.port}`;
  });

  after(async () => {
    await new Promise((resolve) => server.close(resolve));
    fs.rmSync(tempDataDir, { recursive: true, force: true });
    fs.rmSync(tempAuthFolder, { recursive: true, force: true });
  });

  it('rejects unauthorized origins and invalid pairing codes, then pairs once', async () => {
    const healthRes = await fetch(`${baseUrl}/bridge/health`);
    const health = await healthRes.json();
    assert.equal(healthRes.status, 200);
    assert.equal(health.service, 'rulax-device-bridge');
    assert.equal(health.paired, false);

    // Reject unauthorized CORS origin
    const badOriginRes = await fetch(`${baseUrl}/bridge/health`, {
      headers: { Origin: 'https://evil.example.com' }
    });
    assert.equal(badOriginRes.status, 403);

    // Reject unauthenticated status access
    const unauthStatus = await fetch(`${baseUrl}/bridge/status`);
    assert.equal(unauthStatus.status, 401);

    const issued = issueNewPairingCode();
    const badPair = await fetch(`${baseUrl}/bridge/pair`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pairingCode: 'RULAX-0000-0000', userId: 'u1' })
    });
    assert.equal(badPair.status, 401);

    const goodPair = await fetch(`${baseUrl}/bridge/pair`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pairingCode: issued.pairingCode, userId: 'u1' })
    });
    const pairJson = await goodPair.json();
    assert.equal(goodPair.status, 200);
    assert.equal(pairJson.ok, true);
    assert.ok(pairJson.deviceToken);
    assert.ok(pairJson.hmacKey);

    creds = {
      deviceId: pairJson.deviceId,
      deviceToken: pairJson.deviceToken,
      hmacKey: pairJson.hmacKey
    };

    // Single-use pairing code cannot be reused
    const replayPair = await fetch(`${baseUrl}/bridge/pair`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pairingCode: issued.pairingCode, userId: 'u2' })
    });
    assert.equal(replayPair.status, 401);
  });

  it('enforces HMAC signatures, anti-replay nonces, action allowlists, and approval gates', async () => {
    // Reject tampered signature
    const signed = signedHeaders('GET', '/bridge/status');
    const badSigRes = await fetch(`${baseUrl}/bridge/status`, {
      headers: { ...signed.headers, 'X-Rulax-Signature': '0'.repeat(64) }
    });
    assert.equal(badSigRes.status, 401);

    // Accept valid signed request, reject nonce replay
    const okRes = await fetch(`${baseUrl}/bridge/status`, { headers: signed.headers });
    assert.equal(okRes.status, 200);
    const replayRes = await fetch(`${baseUrl}/bridge/status`, { headers: signed.headers });
    assert.equal(replayRes.status, 401);

    // Reject unknown/shell action
    const badActionBody = { actionType: 'exec_shell', args: { cmd: 'whoami' } };
    const badActionReq = signedHeaders('POST', '/bridge/execute', badActionBody);
    const badActionRes = await fetch(`${baseUrl}/bridge/execute`, {
      method: 'POST',
      headers: badActionReq.headers,
      body: badActionReq.rawBody
    });
    assert.equal(badActionRes.status, 400);

    // Reject sensitive action without userApproved: true
    const sensBody = {
      actionType: 'delete_file',
      args: { filePath: path.join(tempAuthFolder, 'hello.txt') },
      authorizedFolders: [tempAuthFolder],
      userApproved: false
    };
    const sensReq = signedHeaders('POST', '/bridge/execute', sensBody);
    const sensRes = await fetch(`${baseUrl}/bridge/execute`, {
      method: 'POST',
      headers: sensReq.headers,
      body: sensReq.rawBody
    });
    assert.equal(sensRes.status, 403);
  });

  it('validates folders, blocks secrets & executables, and runs real Windows info/battery/volume checks', async () => {
    // Sync authorized folder and confirm C:\Windows is rejected
    const folderBody = { folders: [tempAuthFolder, 'C:\\Windows'] };
    const folderReq = signedHeaders('POST', '/bridge/folders', folderBody);
    const folderRes = await fetch(`${baseUrl}/bridge/folders`, {
      method: 'POST',
      headers: folderReq.headers,
      body: folderReq.rawBody
    });
    const folderJson = await folderRes.json();
    assert.equal(folderRes.status, 200);
    assert.equal(folderJson.authorizedFolders.length, 1);
    assert.equal(folderJson.rejected.length, 1);

    // Find authorized files — .env must never appear
    const findBody = { actionType: 'find_files', args: { query: '.' } };
    const findReq = signedHeaders('POST', '/bridge/execute', findBody);
    const findRes = await fetch(`${baseUrl}/bridge/execute`, {
      method: 'POST',
      headers: findReq.headers,
      body: findReq.rawBody
    });
    const findJson = await findRes.json();
    assert.equal(findRes.status, 200);
    assert.equal(findJson.confirmed, true);
    assert.ok(findJson.data.files.some((f) => f.name === 'hello.txt'));
    assert.equal(findJson.data.files.some((f) => f.name === '.env'), false);

    // Opening .bat executable must be blocked
    const batBody = {
      actionType: 'open_file',
      args: { filePath: path.join(tempAuthFolder, 'script.bat') }
    };
    const batReq = signedHeaders('POST', '/bridge/execute', batBody);
    const batRes = await fetch(`${baseUrl}/bridge/execute`, {
      method: 'POST',
      headers: batReq.headers,
      body: batReq.rawBody
    });
    assert.equal(batRes.status, 400);

    // Validate real Windows system_info, battery_status, volume get, and Notepad validation
    const sysBody = { actionType: 'system_info', args: {} };
    const sysReq = signedHeaders('POST', '/bridge/execute', sysBody);
    const sysRes = await fetch(`${baseUrl}/bridge/execute`, {
      method: 'POST',
      headers: sysReq.headers,
      body: sysReq.rawBody
    });
    const sysJson = await sysRes.json();
    assert.equal(sysRes.status, 200);
    assert.equal(sysJson.confirmed, true);
    assert.ok(sysJson.data.hostname);

    const batCheckBody = { actionType: 'battery_status', args: {} };
    const batCheckReq = signedHeaders('POST', '/bridge/execute', batCheckBody);
    const batCheckRes = await fetch(`${baseUrl}/bridge/execute`, {
      method: 'POST',
      headers: batCheckReq.headers,
      body: batCheckReq.rawBody
    });
    const batCheckJson = await batCheckRes.json();
    assert.equal(batCheckRes.status, 200);
    assert.equal(batCheckJson.confirmed, true);

    const volBody = { actionType: 'volume', args: { action: 'get' } };
    const volReq = signedHeaders('POST', '/bridge/execute', volBody);
    const volRes = await fetch(`${baseUrl}/bridge/execute`, {
      method: 'POST',
      headers: volReq.headers,
      body: volReq.rawBody
    });
    const volJson = await volRes.json();
    assert.equal(volRes.status, 200);
    assert.equal(volJson.confirmed, true);
    assert.equal(typeof volJson.data.volumePercent, 'number');

    const valAppBody = { actionType: 'open_app', args: { appName: 'Notepad' } };
    const valAppReq = signedHeaders('POST', '/bridge/validate', valAppBody);
    const valAppRes = await fetch(`${baseUrl}/bridge/validate`, {
      method: 'POST',
      headers: valAppReq.headers,
      body: valAppReq.rawBody
    });
    const valAppJson = await valAppRes.json();
    assert.equal(valAppRes.status, 200);
    assert.equal(valAppJson.valid, true);
    assert.equal(valAppJson.resolvedTarget.appId, 'notepad');
  });

  it('validates Bluetooth actions, enforces pairing approval gates, and reads real Windows Bluetooth status', async () => {
    // Reject missing device argument on bluetooth_connect
    const badBtReq = signedHeaders('POST', '/bridge/validate', {
      actionType: 'bluetooth_connect',
      args: { action: 'connect', device: '' }
    });
    const badBtRes = await fetch(`${baseUrl}/bridge/validate`, {
      method: 'POST',
      headers: badBtReq.headers,
      body: badBtReq.rawBody
    });
    assert.equal(badBtRes.status, 400);

    // Enforce approval gate on sensitive bluetooth_pair
    const pairNoApproveReq = signedHeaders('POST', '/bridge/execute', {
      actionType: 'bluetooth_pair',
      args: { action: 'pair', device: 'TestSpeaker' },
      userApproved: false
    });
    const pairNoApproveRes = await fetch(`${baseUrl}/bridge/execute`, {
      method: 'POST',
      headers: pairNoApproveReq.headers,
      body: pairNoApproveReq.rawBody
    });
    assert.equal(pairNoApproveRes.status, 403);
    const pairNoApproveJson = await pairNoApproveRes.json();
    assert.equal(pairNoApproveJson.code, 'APPROVAL_REQUIRED');

    // Execute real Windows Bluetooth status check
    const btStatusReq = signedHeaders('POST', '/bridge/execute', {
      actionType: 'bluetooth_status',
      args: {}
    });
    const btStatusRes = await fetch(`${baseUrl}/bridge/execute`, {
      method: 'POST',
      headers: btStatusReq.headers,
      body: btStatusReq.rawBody
    });
    const btStatusJson = await btStatusRes.json();
    assert.equal(btStatusRes.status, 200);
    assert.equal(btStatusJson.confirmed, true);
    assert.equal(typeof btStatusJson.data.available, 'boolean');
    assert.ok(Array.isArray(btStatusJson.data.devices));
    assert.ok(btStatusJson.data.radioState);
  });
});
