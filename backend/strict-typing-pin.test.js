// Strict-typing regression pin — malformed-input must produce honest 400s,
// never bare 500s. Before the 2026-12-24 fix, a numeric/object `message`,
// numeric `level`, or missing/numeric mongo-console `command` threw TypeErrors
// inside the handlers and surfaced as 500 — indistinguishable from a server
// outage. Object identity fields (app_name, hostname) were String()-coerced
// into the literal garbage "[object Object]" and stored as aggregation
// identities. These probes pin the corrected contract end-to-end.
//
// Requires: a MongoDB reachable at MONGO_URI (default mongodb://localhost:28000).

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'child_process';

const PORT = 8197;
const BASE = `http://localhost:${PORT}`;
let server;

before(async () => {
  server = spawn('node', ['server.js'], {
    env: { ...process.env, PORT: String(PORT) },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const deadline = Date.now() + 10000;
  for (;;) {
    try {
      await fetch(`${BASE}/api/dashboard/overview`);
      break;
    } catch {
      if (Date.now() > deadline) throw new Error('server did not boot in time');
      await new Promise((r) => setTimeout(r, 150));
    }
  }
});

after(() => { server?.kill(); });

const post = async (path, body) => {
  const r = await fetch(`${BASE}${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  return r.status;
};

test('logs/generate: non-string message is a 400, never a 500', async () => {
  assert.equal(await post('/api/logs/generate', { message: 42 }), 400);
  assert.equal(await post('/api/logs/generate', { message: { x: 1 } }), 400);
  assert.equal(await post('/api/logs/generate', { message: ['a'] }), 400);
  assert.equal(await post('/api/logs/generate', {}), 400);
});

test('logs/generate: non-string level is a 400, never a 500', async () => {
  assert.equal(await post('/api/logs/generate', { message: 'valid', level: 42 }), 400);
  assert.equal(await post('/api/logs/generate', { message: 'valid', level: { x: 1 } }), 400);
});

test('mongodb/execute: missing or non-string command is a 400, never a 500', async () => {
  assert.equal(await post('/api/mongodb/execute', {}), 400);
  assert.equal(await post('/api/mongodb/execute', { command: 42 }), 400);
  assert.equal(await post('/api/mongodb/execute', { command: null }), 400);
  assert.equal(await post('/api/mongodb/execute', { command: '   ' }), 400);
});

test('applications: object identity fields are refused, not coerced to garbage', async () => {
  assert.equal(await post('/api/applications', { app_name: { x: 1 }, environment: 'prod' }), 400);
  assert.equal(await post('/api/applications', { app_name: 'valid-name-pin', environment: { x: 1 } }), 400);
});

test('servers: object identity fields are refused, not coerced to garbage', async () => {
  assert.equal(await post('/api/servers', { hostname: { x: 1 }, environment: 'prod', status: 'active' }), 400);
  assert.equal(await post('/api/servers', { hostname: 'valid-host-pin', environment: ['x'], status: 'active' }), 400);
});

test('control: legitimate inputs still accepted after strict typing', async () => {
  assert.equal(await post('/api/logs/generate', { message: 'pin control', level: 'warn' }), 200);
  assert.equal(await post('/api/mongodb/execute', { command: 'db.applications.count()' }), 200);
  const cleanup = await fetch(`${BASE}/api/applications`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ app_name: 'strict-typing-pin-control', environment: 'staging' }),
  });
  assert.equal(cleanup.status, 201);
  const created = await cleanup.json();
  await fetch(`${BASE}/api/applications/${created._id}`, { method: 'DELETE' });
});

const patch = async (path, body) => {
  const r = await fetch(`${BASE}${path}`, {
    method: 'PATCH',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  return r.status;
};

test('flood: negative, zero and non-numeric counts are 400s, never 500s', async () => {
  assert.equal(await post('/api/test/flood', { count: -5 }), 400);
  assert.equal(await post('/api/test/flood', { count: 0 }), 400);
  assert.equal(await post('/api/test/flood', { count: 'abc' }), 400);
});

test('alerts: malformed id is a 400, nonexistent id is a 404 — never silent success or 500', async () => {
  assert.equal(await patch('/api/alerts/zz', { action: 'acknowledge' }), 400);
  assert.equal(await patch('/api/alerts/000000000000000000000000', { action: 'acknowledge' }), 404);
  assert.equal(await patch('/api/alerts/000000000000000000000000', { action: 'dismiss' }), 404);
});

test('mass-assignment: client-supplied _id is never persisted as primary key', async () => {
  const r = await fetch(`${BASE}/api/applications`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ app_name: 'massassign-pin-probe', environment: 'x', _id: '000000000000000000000000' }),
  });
  assert.equal(r.status, 201);
  const created = await r.json();
  assert.notEqual(created._id, '000000000000000000000000');
  await fetch(`${BASE}/api/applications/${created._id}`, { method: 'DELETE' });
});

test('PUT applications: object-valued app_name is a 400, never coerced garbage identity', async () => {
  // create a target first
  const c = await fetch(`${BASE}/api/applications`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ app_name: `put-pin-${Date.now()}`, environment: 'test' }),
  });
  const created = await c.json();
  const id = created._id;
  try {
    const r = await fetch(`${BASE}/api/applications/${id}`, {
      method: 'PUT', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ app_name: { evil: true } }),
    });
    assert.equal(r.status, 400);
    // non-array linkage also refused
    const r2 = await fetch(`${BASE}/api/applications/${id}`, {
      method: 'PUT', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ server_ids: 'not-an-array' }),
    });
    assert.equal(r2.status, 400);
    // valid control still passes
    const r3 = await fetch(`${BASE}/api/applications/${id}`, {
      method: 'PUT', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ app_name: `put-pin-renamed-${Date.now()}` }),
    });
    assert.equal(r3.status, 200);
  } finally {
    await fetch(`${BASE}/api/applications/${id}`, { method: 'DELETE' });
  }
});

test('PUT servers: object-valued hostname is a 400, valid update passes', async () => {
  const c = await fetch(`${BASE}/api/servers`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ hostname: `put-pin-host-${Date.now()}`, environment: 'test', status: 'active' }),
  });
  const created = await c.json();
  const id = created._id;
  try {
    const r = await fetch(`${BASE}/api/servers/${id}`, {
      method: 'PUT', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ hostname: { evil: true } }),
    });
    assert.equal(r.status, 400);
    const r2 = await fetch(`${BASE}/api/servers/${id}`, {
      method: 'PUT', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ app_ids: 'nope' }),
    });
    assert.equal(r2.status, 400);
    const ok = await fetch(`${BASE}/api/servers/${id}`, {
      method: 'PUT', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ status: 'active' }),
    });
    assert.equal(ok.status, 200);
  } finally {
    await fetch(`${BASE}/api/servers/${id}`, { method: 'DELETE' });
  }
});

test('hotspot analysis: orphaned references render honest attribution, never ambiguous Unknown', async () => {
  // create app+server, generate linked errors, delete the app — the reference
  // is now orphaned — then verify the analysis says so honestly.
  const srv = await fetch(`${BASE}/api/servers`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ hostname: `orphan-pin-host-${Date.now()}`, environment: 'test', status: 'active' }),
  }).then(r => r.json());
  const app = await fetch(`${BASE}/api/applications`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ app_name: `orphan-pin-app-${Date.now()}`, environment: 'test', server_ids: [srv._id] }),
  }).then(r => r.json());
  // generate accepts one log per request — volume must outrank fixture
  // error clusters for the group to appear inside the analysis's top-5 cut.
  for (let i = 0; i < 25; i++) {
    await fetch(`${BASE}/api/logs/generate`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ level: 'ERROR', message: 'orphan pin error', applicationId: app._id, serverId: srv._id }),
    });
  }
  // orphan the reference
  await fetch(`${BASE}/api/applications/${app._id}`, { method: 'DELETE' });

  try {
    const hot = await fetch(`${BASE}/api/triggers/execute`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ triggerType: 'error_hotspot_analysis', params: { hours: 1 } }),
    }).then(r => r.json());
    const rows = hot.data || [];
    const orphanRow = rows.find(r => String(r.sampleMessage || '').includes('orphan pin error'));
    assert.ok(orphanRow, 'the orphaned error group must appear in the analysis');
    assert.equal(orphanRow.application, '(deleted application)');
    assert.notEqual(orphanRow.application, 'Unknown');
  } finally {
    // cleanup must survive assertion failure — the pre-fix shape leaked a
    // server per failed run, visibly polluting the harness topology.
    await fetch(`${BASE}/api/servers/${srv._id}`, { method: 'DELETE' });
  }
});
