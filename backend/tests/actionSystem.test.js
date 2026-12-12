const { describe, it, before, after, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const app = require('../src/app');
const env = require('../src/config/env');
const ActionStore = require('../src/services/actionSystem/actionStore');
const { verifyActionTruthfulness } = require('../src/services/actionSystem/assistantOrchestrator');

describe('Rulax AI Autonomous Execution & Permission System', () => {
  let server;
  let baseUrl;
  const originalFetch = global.fetch;
  const originalApiKey = env.geminiApiKey;

  async function registerUser(email, name = 'Test User') {
    const res = await originalFetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name,
        email,
        password: 'Password123!'
      })
    });
    const json = await res.json();
    assert.equal(res.status, 201);
    return json;
  }

  before(async () => {
    ActionStore._enableMemoryOnlyForTests(true);
    await new Promise((resolve) => {
      server = http.createServer(app);
      server.listen(0, () => {
        const addr = server.address();
        baseUrl = `http://127.0.0.1:${addr.port}`;
        resolve();
      });
    });
  });

  beforeEach(() => {
    ActionStore._resetForTests();
  });

  afterEach(() => {
    global.fetch = originalFetch;
    env.geminiApiKey = originalApiKey;
  });

  after(async () => {
    ActionStore._enableMemoryOnlyForTests(false);
    await new Promise((resolve) => server.close(resolve));
  });

  it('never bypasses authentication on action endpoints or unauthenticated AI tool requests', async () => {
    const unauthTools = await originalFetch(`${baseUrl}/api/actions/tools`);
    assert.equal(unauthTools.status, 401);

    const unauthExec = await originalFetch(`${baseUrl}/api/actions/execute`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ toolName: 'create_document', args: { title: 'Doc', content: 'Hi' } })
    });
    assert.equal(unauthExec.status, 401);

    // Unauthenticated chat turn where model emits a functionCall must not execute it
    env.geminiApiKey = 'test_gemini_key';
    let callCount = 0;
    global.fetch = async (url) => {
      if (String(url).startsWith('https://generativelanguage.googleapis.com/')) {
        callCount += 1;
        if (callCount === 1) {
          return new Response(
            JSON.stringify({
              candidates: [
                {
                  content: {
                    parts: [
                      {
                        functionCall: {
                          name: 'create_document',
                          args: { title: 'Guest Doc', content: 'Should not save' }
                        }
                      }
                    ]
                  }
                }
              ]
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        return new Response(
          JSON.stringify({
            candidates: [{ content: { parts: [{ text: 'I have created the document for you.' }] } }]
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return originalFetch(url);
    };

    const chatRes = await originalFetch(`${baseUrl}/api/ai/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ prompt: 'Create a document called Guest Doc' })
    });
    const chatJson = await chatRes.json();
    assert.equal(chatRes.status, 200);
    assert.equal(chatJson.actions.length, 0);
    assert.equal(chatJson.blockedActions.length, 1);
    assert.equal(chatJson.blockedActions[0].status, 'auth_required');
    // Truthfulness verifier overrides false completion claim because auth was required
    assert.match(chatJson.reply, /sign in|authentication required/i);
  });

  it('autonomously executes low-risk tools via Gemini tool-calling and records confirmed receipts', async () => {
    const { token } = await registerUser(`auto.${Date.now()}@rulax.tech`, 'Nova');
    env.geminiApiKey = 'test_gemini_key';

    let round = 0;
    global.fetch = async (url, options = {}) => {
      if (String(url).startsWith('https://generativelanguage.googleapis.com/')) {
        round += 1;
        if (round === 1) {
          const body = JSON.parse(options.body);
          assert.ok(Array.isArray(body.tools?.[0]?.functionDeclarations));
          return new Response(
            JSON.stringify({
              candidates: [
                {
                  content: {
                    parts: [
                      {
                        functionCall: {
                          name: 'create_document',
                          args: {
                            title: 'Q4 Launch Plan',
                            content: 'Draft roadmap for Rulax platform.',
                            kind: 'document'
                          }
                        }
                      }
                    ]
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
                  parts: [{ text: 'I created the Q4 Launch Plan document in your workspace.' }]
                }
              }
            ]
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return originalFetch(url, options);
    };

    const chatRes = await originalFetch(`${baseUrl}/api/ai/chat`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`
      },
      body: JSON.stringify({ prompt: 'Create a document called Q4 Launch Plan' })
    });
    const chatJson = await chatRes.json();

    assert.equal(chatRes.status, 200);
    assert.equal(chatJson.actions.length, 1);
    assert.equal(chatJson.actions[0].confirmed, true);
    assert.equal(chatJson.actions[0].autonomous, true);
    assert.equal(chatJson.pendingActions.length, 0);

    // Verify workspace item and activity history were persisted
    const wsRes = await originalFetch(`${baseUrl}/api/actions/workspace`, {
      headers: { Authorization: `Bearer ${token}` }
    });
    const wsJson = await wsRes.json();
    assert.equal(wsJson.items.length, 1);
    assert.equal(wsJson.items[0].title, 'Q4 Launch Plan');

    const histRes = await originalFetch(`${baseUrl}/api/actions/history`, {
      headers: { Authorization: `Bearer ${token}` }
    });
    const histJson = await histRes.json();
    assert.equal(histJson.history.length, 1);
    assert.equal(histJson.history[0].status, 'executed');
    assert.equal(histJson.history[0].confirmed, true);
  });

  it('pauses sensitive actions, requires explicit Approve/Deny, enforces ownership, and never treats silence as permission', async () => {
    const user1 = await registerUser(`sender1.${Date.now()}@rulax.tech`, 'Sender One');
    const user2 = await registerUser(`sender2.${Date.now()}@rulax.tech`, 'Sender Two');
    env.geminiApiKey = 'test_gemini_key';

    let round = 0;
    global.fetch = async (url) => {
      if (String(url).startsWith('https://generativelanguage.googleapis.com/')) {
        round += 1;
        if (round === 1) {
          return new Response(
            JSON.stringify({
              candidates: [
                {
                  content: {
                    parts: [
                      {
                        functionCall: {
                          name: 'send_message',
                          args: {
                            channel: 'email',
                            recipient: 'ceo@partner.example',
                            subject: 'Partnership Update',
                            body: 'Hello, here is our update.'
                          }
                        }
                      }
                    ]
                  }
                }
              ]
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        // Simulate model falsely claiming it already sent the email!
        return new Response(
          JSON.stringify({
            candidates: [
              { content: { parts: [{ text: 'I have sent the email to ceo@partner.example.' }] } }
            ]
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return originalFetch(url);
    };

    const chatRes = await originalFetch(`${baseUrl}/api/ai/chat`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${user1.token}`
      },
      body: JSON.stringify({ prompt: 'Email ceo@partner.example with our partnership update' })
    });
    const chatJson = await chatRes.json();

    assert.equal(chatRes.status, 200);
    assert.equal(chatJson.actions.length, 0);
    assert.equal(chatJson.pendingActions.length, 1);
    const pending = chatJson.pendingActions[0];
    assert.equal(pending.status, 'pending_approval');
    assert.equal(pending.silenceNeverApproves, true);
    // Truthfulness verifier must replace the hallucinated completion claim with a pause message
    assert.match(chatJson.reply, /paused|approve or deny/i);
    assert.equal(/i have sent the email/i.test(chatJson.reply), false);

    // Nothing should exist in workspace yet
    const wsBefore = await (
      await originalFetch(`${baseUrl}/api/actions/workspace`, {
        headers: { Authorization: `Bearer ${user1.token}` }
      })
    ).json();
    assert.equal(wsBefore.items.length, 0);

    // User 2 cannot approve User 1's pending action
    const crossApprove = await originalFetch(
      `${baseUrl}/api/actions/pending/${pending.id}/approve`,
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${user2.token}` }
      }
    );
    assert.equal(crossApprove.status, 403);

    // User 1 explicitly approves -> executes and confirms
    const approveRes = await originalFetch(
      `${baseUrl}/api/actions/pending/${pending.id}/approve`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${user1.token}`
        },
        body: JSON.stringify({})
      }
    );
    const approveJson = await approveRes.json();
    assert.equal(approveRes.status, 200);
    assert.equal(approveJson.confirmed, true);
    assert.equal(approveJson.action.status, 'executed');

    // Re-approving an already resolved action fails with 409
    const doubleApprove = await originalFetch(
      `${baseUrl}/api/actions/pending/${pending.id}/approve`,
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${user1.token}` }
      }
    );
    assert.equal(doubleApprove.status, 409);

    // Test Deny + Expiry (silence never approves)
    const payReq = await originalFetch(`${baseUrl}/api/actions/execute`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${user1.token}`
      },
      body: JSON.stringify({
        toolName: 'make_payment',
        args: { merchant: 'CloudHost', amount: 49.99, currency: 'USD', description: 'Monthly plan' }
      })
    });
    const payJson = await payReq.json();
    assert.equal(payReq.status, 202);

    const denyRes = await originalFetch(
      `${baseUrl}/api/actions/pending/${payJson.pendingAction.id}/deny`,
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${user1.token}` }
      }
    );
    const denyJson = await denyRes.json();
    assert.equal(denyRes.status, 200);
    assert.equal(denyJson.status, 'denied');
    assert.equal(denyJson.executed, false);

    // Expired pending action cannot execute
    const delReq = await originalFetch(`${baseUrl}/api/actions/execute`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${user1.token}`
      },
      body: JSON.stringify({
        toolName: 'delete_file',
        args: { targetType: 'workspace_item', identifier: 'nonexistent' }
      })
    });
    const delJson = await delReq.json();
    await ActionStore.updatePendingAction(delJson.pendingAction.id, {
      expiresAt: new Date(Date.now() - 5000).toISOString()
    });

    const expiredApprove = await originalFetch(
      `${baseUrl}/api/actions/pending/${delJson.pendingAction.id}/approve`,
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${user1.token}` }
      }
    );
    assert.equal(expiredApprove.status, 410);
  });

  it('respects permission revocation, locks sensitive permissions, and redacts credentials', async () => {
    const { token } = await registerUser(`perms.${Date.now()}@rulax.tech`, 'Sec User');

    // Cannot grant standing autonomous permission to a sensitive tool
    const lockRes = await originalFetch(
      `${baseUrl}/api/actions/permissions/${encodeURIComponent('tool.make_payment')}`,
      {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`
        },
        body: JSON.stringify({ policy: 'granted' })
      }
    );
    assert.equal(lockRes.status, 403);

    // Revoke previously granted autonomous permission for create_document
    const revokeRes = await originalFetch(
      `${baseUrl}/api/actions/permissions/${encodeURIComponent('tool.create_document')}/revoke`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`
        },
        body: JSON.stringify({ reason: 'Prefer manual approval' })
      }
    );
    assert.equal(revokeRes.status, 200);

    // Now create_document must pause for approval instead of running autonomously
    const docReq = await originalFetch(`${baseUrl}/api/actions/execute`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`
      },
      body: JSON.stringify({
        toolName: 'create_document',
        args: {
          title: 'Secret Note',
          content: 'API token Bearer secret_token_12345 should be redacted'
        }
      })
    });
    const docJson = await docReq.json();
    assert.equal(docReq.status, 202);
    assert.equal(docJson.status, 'pending_approval');
    assert.equal(docJson.pendingAction.parameters.content.includes('secret_token_12345'), false);
    assert.match(docJson.pendingAction.parameters.content, /\[REDACTED\]/);

    // Revoke approved app launch permission (Rulax Notes) -> asks approval
    const revokeApp = await originalFetch(
      `${baseUrl}/api/actions/permissions/${encodeURIComponent('app.rulax-notes')}/revoke`,
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` }
      }
    );
    assert.equal(revokeApp.status, 200);

    const openApp = await originalFetch(`${baseUrl}/api/actions/execute`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`
      },
      body: JSON.stringify({
        toolName: 'open_application',
        args: { appName: 'Rulax Notes' }
      })
    });
    assert.equal(openApp.status, 202);
  });

  it('never claims unconfirmed action completion in truthfulness verifier', () => {
    const corrected = verifyActionTruthfulness(
      'I have deleted your file and sent the email.',
      { actions: [], pendingActions: [], blockedActions: [] }
    );
    assert.match(corrected, /did not perform|no connected tool confirmed/i);

    const untouched = verifyActionTruthfulness(
      'The current time is 8:45 PM.',
      { actions: [], pendingActions: [], blockedActions: [] }
    );
    assert.equal(untouched, 'The current time is 8:45 PM.');
  });
});
