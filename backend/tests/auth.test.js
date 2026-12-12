const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');

process.env.USE_LOCAL_STORE = 'true';
const app = require('../src/app');

const DATA_FILE = path.join(__dirname, '../data/users.json');

describe('Rulax Technology Authentication API', () => {
  let server;
  let baseUrl;
  let originalDbBackup = null;

  before(async () => {
    if (fs.existsSync(DATA_FILE)) {
      originalDbBackup = fs.readFileSync(DATA_FILE, 'utf8');
    }
    await new Promise((resolve) => {
      server = http.createServer(app);
      server.listen(0, () => {
        const addr = server.address();
        baseUrl = `http://127.0.0.1:${addr.port}`;
        resolve();
      });
    });
  });

  after(async () => {
    await new Promise((resolve) => server.close(resolve));
    if (originalDbBackup !== null) {
      fs.writeFileSync(DATA_FILE, originalDbBackup, 'utf8');
    } else if (fs.existsSync(DATA_FILE)) {
      fs.unlinkSync(DATA_FILE);
    }
  });

  it('registers a user, never stores plain text password, and authenticates via login + /me', async () => {
    const email = `test.${Date.now()}@rulax.tech`;
    const plainPassword = 'RulaxSecure99!';

    const regRes = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Nova Chen',
        email,
        password: plainPassword,
        rememberMe: true
      })
    });
    const regJson = await regRes.json();
    assert.equal(regRes.status, 201);
    assert.equal(regJson.success, true);
    assert.ok(regJson.token);
    assert.equal(regJson.user.email, email);
    assert.equal(regJson.user.passwordHash, undefined);

    const rawDb = fs.readFileSync(DATA_FILE, 'utf8');
    assert.equal(rawDb.includes(plainPassword), false, 'Plain text password must never be stored');

    const badLogin = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password: 'WrongPassword1!' })
    });
    assert.equal(badLogin.status, 401);

    const loginRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password: plainPassword, rememberMe: true })
    });
    const loginJson = await loginRes.json();
    assert.equal(loginRes.status, 200);
    assert.ok(loginJson.token);

    const meRes = await fetch(`${baseUrl}/api/auth/me`, {
      headers: { Authorization: `Bearer ${loginJson.token}` }
    });
    const meJson = await meRes.json();
    assert.equal(meRes.status, 200);
    assert.equal(meJson.user.email, email);
    assert.equal(meJson.user.voiceId, null);

    // Reject unauthenticated and invalid voice updates
    const unauthVoice = await fetch(`${baseUrl}/api/auth/voice`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ voiceId: '0df921d5e269420684e4ab96f1ee576e' })
    });
    assert.equal(unauthVoice.status, 401);

    const badVoice = await fetch(`${baseUrl}/api/auth/voice`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${loginJson.token}`
      },
      body: JSON.stringify({ voiceId: 'not-a-valid-voice-id' })
    });
    assert.equal(badVoice.status, 400);

    // Choose initial voice after sign-in
    const pickVoice = await fetch(`${baseUrl}/api/auth/voice`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${loginJson.token}`
      },
      body: JSON.stringify({ voiceId: '79d0bd3e4e5444b18f7b6d89b5927bf1' })
    });
    const pickJson = await pickVoice.json();
    assert.equal(pickVoice.status, 200);
    assert.equal(pickJson.user.voiceId, '79d0bd3e4e5444b18f7b6d89b5927bf1');

    // Change voice afterwards
    const changeVoice = await fetch(`${baseUrl}/api/auth/voice`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${loginJson.token}`
      },
      body: JSON.stringify({ voiceId: '9aeeedf3016b48ddac2903336654c929' })
    });
    const changeJson = await changeVoice.json();
    assert.equal(changeVoice.status, 200);
    assert.equal(changeJson.user.voiceId, '9aeeedf3016b48ddac2903336654c929');

    const meAfterVoice = await fetch(`${baseUrl}/api/auth/me`, {
      headers: { Authorization: `Bearer ${loginJson.token}` }
    });
    const meAfterJson = await meAfterVoice.json();
    assert.equal(meAfterJson.user.voiceId, '9aeeedf3016b48ddac2903336654c929');
  });

  it('supports forgot-password and reset-password with hashed reset token', async () => {
    const email = `reset.${Date.now()}@rulax.tech`;
    await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Kai Vance',
        email,
        password: 'InitialPass123'
      })
    });

    const forgotRes = await fetch(`${baseUrl}/api/auth/forgot-password`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email })
    });
    const forgotJson = await forgotRes.json();
    assert.equal(forgotRes.status, 200);
    assert.ok(forgotJson.devResetToken);

    const resetRes = await fetch(`${baseUrl}/api/auth/reset-password`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        token: forgotJson.devResetToken,
        newPassword: 'UpdatedPass456!'
      })
    });
    assert.equal(resetRes.status, 200);

    const loginNew = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password: 'UpdatedPass456!' })
    });
    assert.equal(loginNew.status, 200);
  });

  it('supports Google OAuth sign-in', async () => {
    const email = `google.${Date.now()}@gmail.com`;
    const gRes = await fetch(`${baseUrl}/api/auth/google`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email,
        name: 'Elena Rostova',
        googleId: 'g_12345'
      })
    });
    const gJson = await gRes.json();
    assert.equal(gRes.status, 200);
    assert.equal(gJson.user.provider, 'google');
    assert.ok(gJson.token);
  });
});
