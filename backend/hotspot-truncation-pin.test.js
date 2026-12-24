// Hotspot-truncation-honesty regression pin — the error_hotspot_analysis
// runbook caps its display at the top 5 groups. Before the 2026-12-24 fix,
// the result copy claimed "Found N errors across 5 hotspots" where N summed
// only the displayed rows and "5 hotspots" asserted a total the pipeline
// never counted — with 24 real groups the claim was false in both numbers.
// The corrected contract: totals describe the entire window and a truncation
// disclosure names the cap whenever more groups exist. Same standard the
// browser-local demo carries.
//
// Requires: a MongoDB reachable at MONGO_URI (default mongodb://localhost:28000).

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'child_process';

const PORT = 8196;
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

const api = async (path, method, body) => {
  const r = await fetch(`${BASE}${path}`, {
    method,
    headers: { 'content-type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: r.status, json: await r.json().catch(() => null) };
};

test('hotspot analysis: truncation disclosed and totals span the whole window', async () => {
  // Seed 7 distinct app+server combos, one error each — small counts keep
  // the fixture clusters from outranking irrelevantly; what matters is the
  // group count exceeding the top-5 cap.
  const combos = [];
  try {
    for (let i = 0; i < 7; i++) {
      const app = await api('/api/applications', 'POST', { app_name: `hotspot-pin-app-${i}`, environment: 'production', description: 'pin fixture' });
      const srv = await api('/api/servers', 'POST', { hostname: `hotspot-pin-host-${i}`, environment: 'production', status: 'active', ip_address: '10.9.9.9' });
      assert.equal(app.status, 201, `app ${i} create`);
      assert.equal(srv.status, 201, `server ${i} create`);
      const appId = app.json.application?._id || app.json._id;
      const srvId = srv.json.server?._id || srv.json._id;
      combos.push({ appId, srvId });
      const gen = await api('/api/logs/generate', 'POST', {
        level: 'ERROR', message: `pin error ${i}`, applicationId: appId, serverId: srvId,
      });
      assert.equal(gen.status, 200, `log ${i} generate`);
    }

    const r = await api('/api/triggers/execute', 'POST', { triggerType: 'error_hotspot_analysis', params: { hours: 48 } });
    assert.equal(r.status, 200);
    const msg = r.json.message;

    // The disclosure must name the cap whenever more than 5 groups exist.
    const groupCountMatch = msg.match(/across (\d+) hotspots?/);
    assert.ok(groupCountMatch, 'message names a hotspot count');
    const totalGroups = parseInt(groupCountMatch[1], 10);
    assert.ok(totalGroups > 5, `fixture must produce more than 5 groups (got ${totalGroups})`);
    assert.ok(
      msg.includes(`top 5 of ${totalGroups} shown`),
      `truncation disclosure missing or wrong: ${msg.split('\n')[0]}`,
    );

    // Totals must span the whole window, not just the displayed rows:
    // the sum of the 5 displayed rows is strictly less than the total.
    const totalMatch = msg.match(/Found (\d+) errors?/);
    const rows = [...msg.matchAll(/→ (\d+) errors?/g)].map((m) => parseInt(m[1], 10));
    const displayedSum = rows.reduce((a, b) => a + b, 0);
    assert.ok(rows.length <= 5, 'at most 5 rows displayed');
    assert.ok(
      parseInt(totalMatch[1], 10) > displayedSum,
      `total (${totalMatch[1]}) must exceed displayed sum (${displayedSum}) when truncated`,
    );
  } finally {
    for (const { appId, srvId } of combos) {
      await api(`/api/applications/${appId}`, 'DELETE').catch(() => {});
      await api(`/api/servers/${srvId}`, 'DELETE').catch(() => {});
    }
  }
});
