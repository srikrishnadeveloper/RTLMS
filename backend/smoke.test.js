// RTLMS smoke tests — the project's first automated verification.
// Boots the real server against a real MongoDB and exercises the API surface
// end-to-end: dashboard shape, application CRUD roundtrip, and the browser
// MongoDB console's read-only/allowlist security boundaries.
//
// Requires: a MongoDB reachable at MONGO_URI (default mongodb://localhost:28000).
// Run: npm test

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'child_process';

const PORT = 8199;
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
  // Wait for the server to accept connections — bounded, so a boot failure
  // surfaces as a test failure rather than a hang.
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

test('dashboard overview has the expected operational shape', async () => {
  const r = await fetch(`${BASE}/api/dashboard/overview`);
  assert.equal(r.status, 200);
  const body = await r.json();
  for (const key of ['applications', 'servers', 'totalLogs', 'activeAlerts']) {
    assert.ok(key in body, `overview missing ${key}`);
  }
  assert.ok(typeof body.totalLogs === 'number');
});

test('application CRUD roundtrip', async () => {
  const create = await fetch(`${BASE}/api/applications`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    // canonical field is app_name — this test itself historically wrote 'name',
    // proof that the previously unvalidated endpoint accepted garbage-shaped
    // writes even from the repo's own suite.
    body: JSON.stringify({ app_name: 'smoke-test-app', status: 'healthy', environment: 'production', description: 'temp' }),
  });
  assert.equal(create.status, 201);
  const created = await create.json();
  const id = created._id || created.id;
  assert.ok(id, `no id in create response: ${JSON.stringify(created).slice(0, 120)}`);

  const list = await fetch(`${BASE}/api/applications`);
  const apps = await list.json();
  assert.ok(apps.some(a => (a._id || a.id) === id || a.app_name === 'smoke-test-app'),
    'created application not visible in list');

  const update = await fetch(`${BASE}/api/applications/${id}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ status: 'degraded' }),
  });
  assert.ok([200, 204].includes(update.status), `update status ${update.status}`);

  const del = await fetch(`${BASE}/api/applications/${id}`, { method: 'DELETE' });
  assert.ok([200, 204].includes(del.status), `delete status ${del.status}`);

  const after = await fetch(`${BASE}/api/applications`);
  const remaining = await after.json();
  assert.ok(!remaining.some(a => (a._id || a.id) === id), 'application still present after delete');
});

test('mongodb console: read-only boundary — write commands rejected', async () => {
  for (const cmd of [
    'db.log_entries.insertOne({x:1})',
    'db.log_entries.deleteMany({})',
    'db.applications.drop()',
    'db.log_entries.updateOne({},{$set:{x:1}})',
  ]) {
    const r = await fetch(`${BASE}/api/mongodb/execute`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ command: cmd }),
    });
    const body = await r.json();
    assert.ok(body.error || (Array.isArray(body.result) && body.result.length >= 0),
      `write command "${cmd}" did not surface an error`);
    // A write command must never return a result object containing data it wrote.
    assert.ok(body.error, `SECURITY: write command "${cmd}" was not rejected — got ${JSON.stringify(body).slice(0, 100)}`);
  }
});

test('mongodb console: collection allowlist enforced', async () => {
  const r = await fetch(`${BASE}/api/mongodb/execute`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ command: 'db.users.find()' }),
  });
  const body = await r.json();
  // Non-allowlisted collections get an explicit refusal naming the constraint —
  // never data, and never a silent empty that masquerades as an empty collection.
  assert.ok(body.error && /not queryable/.test(body.error), `expected explicit refusal, got: ${JSON.stringify(body).slice(0, 120)}`);
  assert.equal(body.result, undefined, 'refusal must not carry a result payload');
});

test('mongodb console: allowlisted find returns bounded data', async () => {
  const r = await fetch(`${BASE}/api/mongodb/execute`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ command: 'db.log_entries.find()' }),
  });
  const body = await r.json();
  assert.ok(Array.isArray(body.result), 'find did not return an array');
  assert.ok(body.result.length <= 20, 'find exceeded its 20-document cap');
});

test('log filter endpoint accepts level filter', async () => {
  const r = await fetch(`${BASE}/api/logs/filter?level=ERROR`);
  assert.equal(r.status, 200);
  const body = await r.json();
  const entries = Array.isArray(body) ? body : body.logs || body.results || [];
  for (const entry of entries.slice(0, 10)) {
    if (entry.level) assert.equal(entry.level, 'ERROR', 'filter leaked a non-ERROR entry');
  }
});

test('triggers: error_hotspot_analysis returns operational shape', async () => {
  const r = await fetch(`${BASE}/api/triggers/execute`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ triggerType: 'error_hotspot_analysis', params: { hours: 48 } }),
  });
  assert.equal(r.status, 200);
  const body = await r.json();
  assert.equal(body.success, true);
  assert.ok(typeof body.message === 'string' && body.message.length > 0);
  assert.ok(Array.isArray(body.data), 'hotspot data missing');
  for (const h of body.data.slice(0, 3)) {
    assert.ok('application' in h && 'server' in h && 'errorCount' in h,
      `hotspot missing keys: ${Object.keys(h)}`);
  }
});

test('triggers: unknown type is refused, not silent', async () => {
  const r = await fetch(`${BASE}/api/triggers/execute`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ triggerType: 'drop_everything' }),
  });
  const body = await r.json();
  assert.equal(body.success, false);
  assert.match(body.message, /unknown trigger/i);
});

test('triggers: retention_cleanup reports a structured summary', async () => {
  const r = await fetch(`${BASE}/api/triggers/execute`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ triggerType: 'data_retention_cleanup', params: {} }),
  });
  const body = await r.json();
  assert.equal(body.success, true);
  assert.ok(typeof body.affected === 'number');
  assert.ok(body.data && 'debugLogsRemoved' in body.data, 'summary missing data detail');
});

test('logs: manual generation stores application_id/server_id as ObjectId (type consistency regression pin)', async () => {
  // 2026-12-19 finding: UI-generated logs historically stored application_id/server_id
  // as STRINGS while seed/ticker logs use ObjectId — the same logical entity then
  // grouped twice in raw aggregations. Writes are now normalized to ObjectId.
  // JSON API responses serialize ObjectId to string, so verification must go direct
  // to the database — anything less would be vacuous.
  // Self-contained fixture: insert our own application rather than depending on
  // pre-seeded data — the original version read apps[0] and passed locally only
  // because the dev database already had applications; CI's fresh mongo has none
  // (failed there with 'Cannot read properties of undefined'). A verification
  // that depends on leftover state is not a verification.
  const { MongoClient, ObjectId: ObjId } = await import('mongodb');
  const mc = new MongoClient(process.env.MONGO_URI || 'mongodb://localhost:28000');
  await mc.connect();
  let appId;
  try {
    const fx = await mc.db('rtlms').collection('applications').insertOne({
      // canonical field is app_name — the first version wrote 'name', which both
      // polluted live data AND crashed the dashboard (undefined appName downstream
      // of the performance aggregation — found in browser verification 2026-12-19)
      app_name: 'type-pin-fixture', environment: 'test', created_at: new Date(),
    });
    appId = String(fx.insertedId);
  } catch (e) {
    await mc.close();
    throw e;
  }
  const marker = 'type-pin-' + Date.now();
  const r = await fetch(`${BASE}/api/logs/generate`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ level: 'INFO', message: marker, applicationId: appId, serverId: null, sourceIp: '127.0.0.1' }),
  });
  assert.equal(r.status, 200);
  try {
    const doc = await mc.db('rtlms').collection('log_entries').findOne({ message: marker });
    assert.ok(doc, 'inserted log not found in db');
    assert.ok(doc.application_id instanceof ObjId,
      `application_id stored as ${typeof doc.application_id} — regression to string typing`);
    assert.equal(String(doc.application_id), appId, 'application_id value mismatch');
  } finally {
    // the fixture must leave zero trace: leftover rows pollute live analytics
    // (this exact pollution white-screened the dashboard before cleanup existed)
    try {
      await mc.db('rtlms').collection('log_entries').deleteMany({ application_id: new ObjId(appId) });
      await mc.db('rtlms').collection('applications').deleteOne({ _id: new ObjId(appId) });
    } catch (_) { /* best-effort cleanup never masks the assertion outcome */ }
    await mc.close();
  }
});

test('logs: manual generation rejects invalid levels and oversized messages', async () => {
  // Level is an aggregation key across by-level counts, filters and threshold
  // rules — arbitrary strings silently polluted every one of those views.
  const bad = await fetch(`${BASE}/api/logs/generate`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ message: 'pin-test', level: 'NONSENSE' }),
  });
  assert.equal(bad.status, 400);
  const huge = await fetch(`${BASE}/api/logs/generate`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ message: 'x'.repeat(4001) }),
  });
  assert.equal(huge.status, 400);
  // The valid taxonomy still works — case-normalized.
  const good = await fetch(`${BASE}/api/logs/generate`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ message: 'pin-valid-' + Date.now(), level: 'warn' }),
  });
  assert.equal(good.status, 200);
  const body = await good.json();
  assert.equal(body.log.level, 'WARN');
});

test('triggers: service health window is positive and bounded', async () => {
  async function run(hours) {
    const r = await fetch(`${BASE}/api/triggers/execute`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ triggerType: 'service_health_report', params: { hours } }),
    });
    assert.equal(r.status, 200);
    return r.json();
  }
  const capped = await run(99999);
  assert.match(capped.message, /^720h Report/);
  const fallback = await run(0);
  assert.match(fallback.message, /^24h Report/);
});

test('triggers: retention cleanup rejects explicit invalid day windows before mutation', async () => {
  // Negative input once flipped the cutoff into the future; silently replacing
  // it with the default is still destructive because nonsense input then deletes
  // ordinary old rows. Invalid explicit values must fail before any mutation.
  const { MongoClient } = await import('mongodb');
  const mc = new MongoClient(process.env.MONGO_URI || 'mongodb://localhost:28000');
  await mc.connect();
  const marker = 'retention-invalid-pin-' + Date.now();
  try {
    await mc.db('rtlms').collection('log_entries').insertOne({
      log_id: marker,
      timestamp: new Date(Date.now() - 45 * 86400000),
      level: 'DEBUG',
      message: marker,
      source_ip: '127.0.0.1',
      tags: ['retention-test'],
      metadata: { test: true },
    });
    for (const params of [
      { logDays: -5, alertDays: 7 },
      { logDays: 30, alertDays: 0 },
      { logDays: 3651, alertDays: 7 },
      { logDays: 'not-a-number', alertDays: 7 },
    ]) {
      const r = await fetch(`${BASE}/api/triggers/execute`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ triggerType: 'data_retention_cleanup', params }),
      });
      assert.equal(r.status, 400, `expected invalid params to reject: ${JSON.stringify(params)}`);
      const body = await r.json();
      assert.equal(body.success, false);
      assert.match(body.message, /between 1 and 3650/);
      assert.equal(await mc.db('rtlms').collection('log_entries').countDocuments({ log_id: marker }), 1,
        'invalid retention input must not delete the fixture');
    }
  } finally {
    try { await mc.db('rtlms').collection('log_entries').deleteMany({ log_id: marker }); } catch (_) {}
    await mc.close();
  }
});

test('update endpoints reject operator/dot-path/prototype keys as client errors', async () => {
  const create = await fetch(`${BASE}/api/applications`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ app_name: 'keyguard-test-app', status: 'healthy', environment: 'production' }),
  });
  assert.equal(create.status, 201);
  const created = await create.json();
  const id = created._id || created.id;
  try {
    for (const bad of ['$where', 'meta.nested', '__proto__', 'constructor']) {
      const res = await fetch(`${BASE}/api/applications/${id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ [bad]: 'injected' }),
      });
      assert.equal(res.status, 400, `key ${bad} must be rejected as a client error, got ${res.status}`);
    }
    // legitimate updates still work after the guard
    const ok = await fetch(`${BASE}/api/applications/${id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: 'degraded' }),
    });
    assert.ok([200, 204].includes(ok.status), `legitimate update must survive the guard, got ${ok.status}`);
  } finally {
    await fetch(`${BASE}/api/applications/${id}`, { method: 'DELETE' });
  }
});
