// Inverse-linkage maintenance regression pin — applications.server_ids and
// servers.app_ids must stay consistent across create/update/delete. Before
// the resync helper, the inverse direction silently drifted: API consumers
// saw broken linkage while the UI recomputed client-side.
//
// Requires: MongoDB at MONGO_URI (default mongodb://localhost:28000).
// Run: npm test

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'child_process';

const PORT = 8198;
const BASE = `http://localhost:${PORT}`;
let server;
let serverLog = '';

before(async () => {
  server = spawn('node', ['server.js'], {
    env: { ...process.env, PORT: String(PORT) },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  server.stdout.on('data', d => { serverLog += d; });
  server.stderr.on('data', d => { serverLog += d; });
  const deadline = Date.now() + 10000;
  for (;;) {
    try {
      await fetch(`${BASE}/api/dashboard/overview`);
      return;
    } catch {
      if (Date.now() > deadline) {
        throw new Error(`server never became ready. Output:\n${serverLog.slice(0, 500)}`);
      }
      await new Promise(r => setTimeout(r, 250));
    }
  }
});

after(() => { server?.kill(); });

const j = (r) => r.json();

test('create: server inverse links populate from the forward edge', async () => {
  const srv = await fetch(`${BASE}/api/servers`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ hostname: `inv-pin-srv-${Date.now()}`, ip_address: '10.9.9.9', environment: 'test', status: 'active' }),
  }).then(j);
  const app = await fetch(`${BASE}/api/applications`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ app_name: `inv-pin-app-${Date.now()}`, environment: 'test', server_ids: [srv._id] }),
  }).then(j);
  assert.ok(app._id, 'application created');

  const servers = await fetch(`${BASE}/api/servers`).then(j);
  const linked = servers.find(s => s._id === srv._id);
  assert.ok(
    (linked.app_ids || []).map(String).includes(String(app._id)),
    'server must carry the application id in app_ids after creation',
  );

  // cleanup
  await fetch(`${BASE}/api/applications/${app._id}`, { method: 'DELETE' });
  await fetch(`${BASE}/api/servers/${srv._id}`, { method: 'DELETE' });
});

test('delete: inverse references are pulled everywhere', async () => {
  const srv = await fetch(`${BASE}/api/servers`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ hostname: `inv-pin-del-srv-${Date.now()}`, ip_address: '10.9.9.8', environment: 'test', status: 'active' }),
  }).then(j);
  const app = await fetch(`${BASE}/api/applications`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ app_name: `inv-pin-del-app-${Date.now()}`, environment: 'test', server_ids: [srv._id] }),
  }).then(j);

  await fetch(`${BASE}/api/applications/${app._id}`, { method: 'DELETE' });
  const servers = await fetch(`${BASE}/api/servers`).then(j);
  const after1 = servers.find(s => s._id === srv._id);
  assert.ok(
    !(after1.app_ids || []).map(String).includes(String(app._id)),
    'deleted application id must not linger in server app_ids',
  );

  await fetch(`${BASE}/api/servers/${srv._id}`, { method: 'DELETE' });
});
