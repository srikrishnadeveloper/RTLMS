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
