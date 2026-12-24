import express from 'express';
import cors from 'cors';
import { MongoClient, ObjectId } from 'mongodb';
import { WebSocketServer } from 'ws';
import { createServer } from 'http';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const app = express();
const server = createServer(app);
const wss = new WebSocketServer({ server, path: '/ws' });

// --- Config ---
const PORT = process.env.PORT || 8080;
const MONGO_URI = process.env.MONGO_URI || 'mongodb://localhost:28000';
const DB_NAME = 'rtlms';
const __dirname = path.dirname(fileURLToPath(import.meta.url));

// --- Middleware ---
// Escape user input for literal substring search. Raw user input in a MongoDB
// $regex is both an exactness bug (a user searching 'error[500]' gets regex
// semantics, not their literal text) and a ReDoS vector — catastrophic-
// backtracking patterns like (a+)+$ can hang the database engine.
const escapeRegex = (value) => String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// Clamp pagination: unbounded limits let any client pull the entire collection
// in one request (memory and bandwidth exhaustion).
const clampLimit = (raw, fallback, max = 500) => {
  const parsed = parseInt(raw, 10);
  if (!Number.isFinite(parsed) || parsed < 1) return fallback;
  return Math.min(parsed, max);
};

app.use(cors({ origin: ['http://localhost:5173', 'http://localhost:3000'], credentials: true }));
app.use(express.json());

// --- MongoDB ---
let db;
const mongo = new MongoClient(MONGO_URI);

async function connectDB() {
  await mongo.connect();
  db = mongo.db(DB_NAME);
  console.log(`Connected to MongoDB: ${DB_NAME}`);
}

function col(name) { return db.collection(name); }

// Update-field filter: client keys flow into $set verbatim, so an operator
// key (`$where`), a dot-path (`a.b` reaching unintended nested fields), or a
// prototype-mutating name would write outside the operator's intent. Reject
// them as client errors instead of silently writing corrupt shapes.
function unsafeUpdateKey(k) {
  return k.startsWith('$') || k.includes('.') || k === '__proto__' || k === 'constructor' || k === 'prototype';
}

// --- WebSocket ---
function broadcast(topic, data) {
  const msg = JSON.stringify({ topic, data });
  wss.clients.forEach(c => { if (c.readyState === 1) c.send(msg); });
}

// --- Helpers ---
function hexId() { return crypto.randomBytes(4).toString('hex'); }

// ===================== ROUTES =====================

// --- Dashboard ---
app.get('/api/dashboard/overview', async (req, res) => {
  try {
    const [applications, servers, totalLogs, activeAlerts, recentErrors, serversByDc] = await Promise.all([
      col('applications').countDocuments(),
      col('servers').countDocuments(),
      col('log_entries').countDocuments(),
      col('alerts').countDocuments({ status: 'ACTIVE' }),
      col('log_entries').countDocuments({
        level: 'ERROR',
        timestamp: { $gte: new Date(Date.now() - 86400000) }
      }),
      // Servers carry `region`, never `datacenter` — grouping by the latter
      // produced a permanently null-keyed distribution (surfaced by the
      // demo/backend shape-diff harness). Region is this product's datacenter
      // concept; the response key stays for contract stability.
      col('servers').aggregate([
        { $group: { _id: '$region', count: { $sum: 1 } } },
        { $project: { datacenter: '$_id', count: 1, _id: 0 } }
      ]).toArray()
    ]);
    res.json({ applications, servers, totalLogs, activeAlerts, recentErrors, serversByDatacenter: serversByDc });
  } catch (e) { console.error('Failed to fetch dashboard:', e); res.status(500).json({ error: 'Failed to fetch dashboard' }); }
});


// Inverse-link maintenance: server_ids on applications and app_ids on servers
// are two views of one relationship. Nothing maintained the inverse — an app
// created with linked servers left those servers' app_ids empty, and API
// consumers saw broken reverse linkage while the UI papered over it by
// recomputing client-side (surfaced by the browser-driven verification lane).
// The resync is deliberately crude and correct: pull the id everywhere, then
// re-add exactly where the forward relationship says it belongs.
async function resyncInverseLinks(inverseColName, inverseField, docId, forwardIds) {
  const inverse = col(inverseColName);
  await inverse.updateMany({}, { $pull: { [inverseField]: { $in: idForms(docId) } } });
  if (Array.isArray(forwardIds) && forwardIds.length) {
    const targets = forwardIds
      .filter((id) => id != null)
      .map((id) => (ObjectId.isValid(String(id)) && String(id).length === 24 ? new ObjectId(String(id)) : id));
    if (targets.length) {
      await inverse.updateMany({ _id: { $in: targets } }, { $addToSet: { [inverseField]: docId } });
    }
  }
}

// --- Applications CRUD ---
app.get('/api/applications', async (req, res) => {
  try { res.json(await col('applications').find().toArray()); }
  catch (e) { console.error('Failed to fetch applications:', e); res.status(500).json({ error: 'Failed to fetch applications' }); }
});

app.post('/api/applications', async (req, res) => {
  try {
    // app_name is the display/aggregation identity everywhere downstream
    // (analytics rows, alert messages, ticker text). A nameless application
    // renders as undefined and once crashed the dashboard — the write side
    // is where that class must be closed.
    // Strict typing: String({}) coerces to the literal garbage string
    // "[object Object]" — which would then become the aggregation identity
    // of an application in every downstream view.
    if (typeof req.body.app_name !== 'string' || !req.body.app_name.trim()) {
      return res.status(400).json({ error: 'app_name is required and must be a string' });
    }
    if (typeof req.body.environment !== 'string' || !req.body.environment.trim()) {
      return res.status(400).json({ error: 'Missing required field(s): environment (must be a string)' });
    }
    const cleanName = String(req.body.app_name).trim();
    // app_name is the display/aggregation identity in every downstream view —
    // two applications sharing it are indistinguishable in analytics, alerts
    // and the ticker. Reject duplicates instead of corrupting operations.
    const existing = await col('applications').findOne({ app_name: cleanName });
    if (existing) {
      return res.status(409).json({ error: `An application named "${cleanName}" already exists` });
    }
    // _id must be server-minted: spreading req.body verbatim let a client
    // choose primary keys (verified live — an application was created with
    // caller-supplied _id '000000000000000000000000'), enabling collision
    // chaos and predictable-identity attacks on inverse linkage.
    const { _id: _clientId, ...bodyFields } = req.body;
    const doc = { ...bodyFields, app_name: cleanName, created_at: req.body.created_at || new Date().toISOString() };
    const result = await col('applications').insertOne(doc);
    await resyncInverseLinks('servers', 'app_ids', result.insertedId, doc.server_ids);
    res.status(201).json({ ...doc, _id: result.insertedId });
  } catch (e) { console.error('Failed to create applications:', e); res.status(500).json({ error: 'Failed to create applications' }); }
});

app.put('/api/applications/:id', async (req, res) => {
  try {
    const id = req.params.id;
    const filter = ObjectId.isValid(id) && id.length === 24 ? { _id: new ObjectId(id) } : { _id: id };
    const update = {};
    for (const [k, v] of Object.entries(req.body)) {
      if (k === '_id') continue;
      if (unsafeUpdateKey(k)) return res.status(400).json({ error: `Field name not allowed: ${k}` });
      if (v != null) update[k] = v;
    }
    // Strict typing on update just like create: String()-coercing a non-string
    // here stores the literal garbage "[object Object]" as the application's
    // display identity (verified live in the PUT path after the POST fix).
    for (const field of ['app_name', 'environment']) {
      if (update[field] !== undefined && (typeof update[field] !== 'string' || !update[field].trim())) {
        return res.status(400).json({ error: `${field} must be a non-empty string when provided` });
      }
    }
    if (update.server_ids !== undefined && !Array.isArray(update.server_ids)) {
      return res.status(400).json({ error: 'server_ids must be an array when provided' });
    }
    if (update.app_name) {
      const cleanName = String(update.app_name).trim();
      update.app_name = cleanName;
      const clash = await col('applications').findOne({ app_name: cleanName });
      if (clash && clash._id.toString() !== (filter._id?.toString?.() ?? filter._id)) {
        return res.status(409).json({ error: `An application named "${cleanName}" already exists` });
      }
    }
    const result = await col('applications').findOneAndUpdate(filter, { $set: update }, { returnDocument: 'after' });
    if (!result) return res.status(404).json({ error: 'Not found' });
    if ('server_ids' in req.body) {
      const idForLinks = result._id;
      await resyncInverseLinks('servers', 'app_ids', idForLinks, result.server_ids);
    }
    res.json(result);
  } catch (e) { console.error('Failed to update applications:', e); res.status(500).json({ error: 'Failed to update applications' }); }
});

// Inverse-linkage arrays mix representations: seed-era links are strings,
// UI-era links ObjectIds. Pulling only one form silently orphans the other.
const idForms = (id) => {
  const forms = [];
  if (id instanceof ObjectId) forms.push(id);
  else if (ObjectId.isValid(id) && String(id).length === 24) forms.push(new ObjectId(id));
  forms.push(String(id));
  return forms;
};

app.delete('/api/applications/:id', async (req, res) => {
  try {
    const id = req.params.id;
    const filter = ObjectId.isValid(id) && id.length === 24 ? { _id: new ObjectId(id) } : { _id: id };
    // Logs are historical records and are retained, not cascaded — but a
    // bare {success:true} implied the application's data was gone. Report
    // exactly what was retained so the operator is not misled.
    const logFilter = { $or: [
      { application_id: ObjectId.isValid(id) && id.length === 24 ? new ObjectId(id) : id },
      { application_id: id },
    ] };
    const retainedLogs = await col('log_entries').countDocuments(logFilter);
    const result = await col('applications').deleteOne(filter);
    if (result.deletedCount === 0) return res.status(404).json({ error: 'Not found' });
    const deletedId = ObjectId.isValid(id) && id.length === 24 ? new ObjectId(id) : id;
    await col('servers').updateMany({}, { $pull: { app_ids: { $in: idForms(deletedId) } } });
    res.json({ success: true, retainedLogs });
  } catch (e) { console.error('Failed to delete applications:', e); res.status(500).json({ error: 'Failed to delete applications' }); }
});

// --- Servers CRUD ---
app.get('/api/servers', async (req, res) => {
  try { res.json(await col('servers').find().toArray()); }
  catch (e) { console.error('Failed to fetch servers:', e); res.status(500).json({ error: 'Failed to fetch servers' }); }
});

app.post('/api/servers', async (req, res) => {
  try {
    if (typeof req.body.hostname !== 'string' || !req.body.hostname.trim()) {
      return res.status(400).json({ error: 'hostname is required and must be a string' });
    }
    // Incomplete records must not enter silently: a server without
    // environment/status renders as a degenerate card consumers can't
    // reason about (verified live 2026-12-23).
    const missingServerFields = ['environment', 'status'].filter((f) => typeof req.body[f] !== 'string' || !req.body[f].trim());
    if (missingServerFields.length) {
      return res.status(400).json({ error: `Missing required field(s): ${missingServerFields.join(', ')}` });
    }
    const { _id: _clientId, ...serverFields } = req.body;
    const doc = { ...serverFields, hostname: String(req.body.hostname).trim() };
    const result = await col('servers').insertOne(doc);
    await resyncInverseLinks('applications', 'server_ids', result.insertedId, doc.app_ids);
    res.status(201).json({ ...doc, _id: result.insertedId });
  } catch (e) { console.error('Failed to create servers:', e); res.status(500).json({ error: 'Failed to create servers' }); }
});

app.put('/api/servers/:id', async (req, res) => {
  try {
    const id = req.params.id;
    const filter = ObjectId.isValid(id) && id.length === 24 ? { _id: new ObjectId(id) } : { _id: id };
    const update = {};
    for (const [k, v] of Object.entries(req.body)) {
      if (k === '_id') continue;
      if (unsafeUpdateKey(k)) return res.status(400).json({ error: `Field name not allowed: ${k}` });
      if (v != null) update[k] = v;
    }
    for (const field of ['hostname', 'environment', 'status']) {
      if (update[field] !== undefined && (typeof update[field] !== 'string' || !update[field].trim())) {
        return res.status(400).json({ error: `${field} must be a non-empty string when provided` });
      }
    }
    if (update.app_ids !== undefined && !Array.isArray(update.app_ids)) {
      return res.status(400).json({ error: 'app_ids must be an array when provided' });
    }
    const result = await col('servers').findOneAndUpdate(filter, { $set: update }, { returnDocument: 'after' });
    if (!result) return res.status(404).json({ error: 'Not found' });
    if ('app_ids' in req.body) {
      await resyncInverseLinks('applications', 'server_ids', result._id, result.app_ids);
    }
    res.json(result);
  } catch (e) { console.error('Failed to update servers:', e); res.status(500).json({ error: 'Failed to update servers' }); }
});

app.delete('/api/servers/:id', async (req, res) => {
  try {
    const id = req.params.id;
    const filter = ObjectId.isValid(id) && id.length === 24 ? { _id: new ObjectId(id) } : { _id: id };
    const result = await col('servers').deleteOne(filter);
    if (result.deletedCount === 0) return res.status(404).json({ error: 'Not found' });
    const deletedId = ObjectId.isValid(id) && id.length === 24 ? new ObjectId(id) : id;
    await col('applications').updateMany({}, { $pull: { server_ids: { $in: idForms(deletedId) } } });
    res.json({ success: true });
  } catch (e) { console.error('Failed to delete servers:', e); res.status(500).json({ error: 'Failed to delete servers' }); }
});

// --- Alerts ---
app.get('/api/alerts', async (req, res) => {
  try { res.json(await col('alerts').find({ status: 'ACTIVE' }).sort({ created_at: -1 }).toArray()); }
  catch (e) { console.error('Failed to fetch alerts:', e); res.status(500).json({ error: 'Failed to fetch alerts' }); }
});

app.get('/api/alerts/all', async (req, res) => {
  try { res.json(await col('alerts').find().sort({ created_at: -1 }).toArray()); }
  catch (e) { console.error('Failed to fetch alerts:', e); res.status(500).json({ error: 'Failed to fetch alerts' }); }
});

app.patch('/api/alerts/acknowledge-all', async (req, res) => {
  try {
    await col('alerts').updateMany({ status: 'ACTIVE' }, { $set: { status: 'ACKNOWLEDGED', acknowledged_at: new Date() } });
    broadcast('alerts', []);
    res.json({ success: true });
  } catch (e) { console.error('Failed to update alerts:', e); res.status(500).json({ error: 'Failed to update alerts' }); }
});

app.patch('/api/alerts/:id', async (req, res) => {
  try {
    const { action } = req.body;
    if (action !== 'acknowledge' && action !== 'dismiss') {
      return res.status(400).json({ error: 'action must be acknowledge or dismiss' });
    }
    // new ObjectId() throws on malformed ids — a truncated alert link is a
    // client error (400), not a server failure (500).
    if (!ObjectId.isValid(req.params.id)) {
      return res.status(400).json({ error: 'malformed alert id' });
    }
    const _id = new ObjectId(req.params.id);
    // An update that matches nothing must not report success — a silent no-op
    // success tells the operator an alert was handled when nothing happened.
    const update = action === 'acknowledge'
      ? { $set: { status: 'ACKNOWLEDGED', acknowledged_at: new Date() } }
      : { $set: { status: 'DISMISSED', dismissed_at: new Date() } };
    const result = await col('alerts').updateOne({ _id }, update);
    if (result.matchedCount === 0) {
      return res.status(404).json({ error: 'alert not found' });
    }
    const active = await col('alerts').find({ status: 'ACTIVE' }).sort({ created_at: -1 }).toArray();
    broadcast('alerts', active);
    res.json({ success: true });
  } catch (e) { console.error('Failed to update alerts:', e); res.status(500).json({ error: 'Failed to update alerts' }); }
});

// --- Logs ---
app.get('/api/logs/recent', async (req, res) => {
  try {
    const limit = clampLimit(req.query.limit, 50);
    const logs = await col('log_entries').find().sort({ timestamp: -1 }).limit(limit).toArray();
    res.json(logs);
  } catch (e) { console.error('Failed to fetch logs:', e); res.status(500).json({ error: 'Failed to fetch logs' }); }
});

app.get('/api/logs/by-level', async (req, res) => {
  try {
    const counts = await col('log_entries').aggregate([
      { $group: { _id: '$level', count: { $sum: 1 } } }
    ]).toArray();
    const result = {};
    for (const lvl of ['ERROR', 'WARN', 'INFO', 'DEBUG']) {
      const found = counts.find(c => c._id === lvl);
      result[lvl] = found ? found.count : 0;
    }
    // Return as array format matching the Spring Boot response
    res.json(counts.map(c => ({ _id: c._id, count: c.count })));
  } catch (e) { console.error('Failed to fetch logs:', e); res.status(500).json({ error: 'Failed to fetch logs' }); }
});

app.get('/api/logs/filter', async (req, res) => {
  try {
    const { level, application, server: srv, startDate, endDate, search, limit: lim } = req.query;
    // Query-string scalars must be coerced before entering filters: with the
    // extended query parser, `?level[$ne]=x` arrives as an OBJECT, and passing
    // it through verbatim is classic MongoDB operator injection.
    const str = (v) => (typeof v === 'string' ? v : null);
    const filter = {};
    if (str(level)) filter.level = str(level);
    if (str(application)) {
      const app = str(application);
      const isObjId = ObjectId.isValid(app) && app.length === 24;
      filter.application_id = isObjId
        ? { $in: [app, new ObjectId(app)] }
        : app;
    }
    if (str(srv)) {
      const server = str(srv);
      const isObjId = ObjectId.isValid(server) && server.length === 24;
      filter.server_id = isObjId
        ? { $in: [server, new ObjectId(server)] }
        : server;
    }
    if (startDate || endDate) {
      filter.timestamp = {};
      if (startDate) filter.timestamp.$gte = new Date(startDate);
      if (endDate) filter.timestamp.$lte = new Date(endDate);
    }
    if (search) filter.message = { $regex: escapeRegex(search), $options: 'i' };
    const limit = clampLimit(lim, 100);
    const logs = await col('log_entries').find(filter).sort({ timestamp: -1 }).limit(limit).toArray();
    res.json(logs);
  } catch (e) { console.error('Failed to fetch logs:', e); res.status(500).json({ error: 'Failed to fetch logs' }); }
});

app.post('/api/logs/generate', async (req, res) => {
  try {
    // Strict typing, not coercion: String(42) or String({}) would silently
    // store garbage, and calling .trim()/.toUpperCase() on non-strings threw
    // a bare 500 indistinguishable from a server outage (verified live
    // 2026-12-24: numeric message, object message, numeric level all 500ed).
    if (typeof req.body.message !== 'string' || !req.body.message.trim()) {
      return res.status(400).json({ error: 'Message is required and must be a string' });
    }
    // Level is an aggregation key across the whole dashboard (by-level counts,
    // filters, threshold rules). Accepting arbitrary strings here silently
    // polluted every one of those views — restrict to the known taxonomy.
    const VALID_LEVELS = ['DEBUG', 'INFO', 'WARN', 'ERROR', 'CRITICAL'];
    if (req.body.level !== undefined && typeof req.body.level !== 'string') {
      return res.status(400).json({ error: 'level must be a string' });
    }
    const level = (req.body.level || 'INFO').toUpperCase();
    if (!VALID_LEVELS.includes(level)) {
      return res.status(400).json({ error: `Invalid level; must be one of ${VALID_LEVELS.join(', ')}` });
    }
    if (req.body.message.length > 4000) {
      return res.status(400).json({ error: 'Message too long (max 4000 chars)' });
    }
    const doc = {
      log_id: 'LOG-' + hexId(),
      timestamp: new Date(),
      level,
      message: req.body.message || '',
      source_ip: req.body.sourceIp || '127.0.0.1',
      application_id: (req.body.applicationId && ObjectId.isValid(req.body.applicationId) && req.body.applicationId.length === 24) ? new ObjectId(req.body.applicationId) : (req.body.applicationId || null),
      server_id: (req.body.serverId && ObjectId.isValid(req.body.serverId) && req.body.serverId.length === 24) ? new ObjectId(req.body.serverId) : (req.body.serverId || null),
      stack_trace: req.body.stackTrace || null,
      tags: req.body.tags || [],
      metadata: req.body.metadata || {}
    };
    await col('log_entries').insertOne(doc);
    // Broadcast recent logs
    const recent = await col('log_entries').find().sort({ timestamp: -1 }).limit(10).toArray();
    broadcast('logs', recent);
    res.json({ success: true, log: doc });
  } catch (e) { console.error('Failed to generate logs:', e); res.status(500).json({ error: 'Failed to generate logs' }); }
});

// Canonical alert threshold rules — the single definition both the flood-test
// inline check and the background ticker evaluate. Rules fire when the count of
// logs at the given level from one app exceeds `count` within a rolling 5 minutes.
const THRESHOLD_RULES = [
  { id: 'error_spike', level: 'ERROR', count: 10, severity: 'HIGH',     name: 'Error Spike',  desc: '10+ errors from the same app in 5 minutes' },
  { id: 'error_storm', level: 'ERROR', count: 20, severity: 'CRITICAL', name: 'Error Storm',  desc: '20+ errors from the same app in 5 minutes — critical threshold breached' },
];

// --- Test: flood ERROR logs to trigger threshold alerts ---
// POST /api/test/flood  body: { appId?: string, count?: number }
app.post('/api/test/flood', async (req, res) => {
  try {
    const allApps = await col('applications').find().toArray();
    if (!allApps.length) return res.status(400).json({ error: 'No apps in DB' });
    const appId = req.body.appId
      ? (ObjectId.isValid(req.body.appId) ? new ObjectId(req.body.appId) : req.body.appId)
      : allApps[0]._id;
    const targetApp = allApps.find(a => a._id.toString() === appId.toString()) || allApps[0];
    // Count validation: parseInt('-5') is truthy, so the old `|| 25` fallback
    // let negative counts through — Array.from({length: -5}) yields zero docs
    // and insertMany([]) throws, surfacing as a bare 500 (verified live).
    // A caller who provides a count must provide a valid one; silently
    // reshaping garbage into 25 inserts would misreport the test's scale.
    const parsedCount = parseInt(req.body.count);
    if (req.body.count !== undefined && (!Number.isFinite(parsedCount) || parsedCount < 1)) {
      return res.status(400).json({ error: 'count must be a positive integer (max 50)' });
    }
    const count = Math.min(Number.isFinite(parsedCount) ? parsedCount : 25, 50);

    const docs = Array.from({ length: count }, () => ({
      log_id:         'LOG-' + hexId(),
      timestamp:      new Date(),
      level:          'ERROR',
      message:        `[TEST] Simulated error flood for threshold alert testing — app: ${targetApp.app_name}`,
      source_ip:      '127.0.0.1',
      application_id: targetApp._id,
      server_id:      null,
      stack_trace:    'Error: simulated\n    at test (/test.js:1:1)',
      tags:           ['test', 'flood'],
      metadata:       { test: true },
    }));
    await col('log_entries').insertMany(docs);

    // Rebroadcast recent logs
    const recent = await col('log_entries').find().sort({ timestamp: -1 }).limit(10).toArray();
    broadcast('logs', recent);

    // Inline threshold check — evaluates the canonical shared rules
    const RULES = THRESHOLD_RULES;
    const since = new Date(Date.now() - 5 * 60 * 1000);
    const cnt = await col('log_entries').countDocuments({ application_id: targetApp._id, level: 'ERROR', timestamp: { $gte: since } });
    const triggered = [];
    for (const rule of RULES) {
      if (cnt < rule.count) continue;
      const existing = await col('alerts').findOne({ application_id: targetApp._id, alert_name: rule.name, status: 'ACTIVE' });
      if (existing) {
        await col('alerts').updateOne({ _id: existing._id }, { $inc: { trigger_count: 1 }, $set: { last_triggered: new Date(), condition: `ERROR count=${cnt} in last 5 min (threshold ≥ ${rule.count})` } });
        triggered.push(`${rule.name} (updated, count=${cnt})`);
      } else {
        await col('alerts').insertOne({
          alert_id:     'ALT-' + hexId().toUpperCase(),
          alert_name:   rule.name,
          description:  rule.desc,
          severity:     rule.severity,
          status:       'ACTIVE',
          source:       'test_flood',
          rule_name:    `${rule.count}+ ERROR logs from same app within 5 min`,
          condition:    `ERROR count=${cnt} in last 5 min (threshold ≥ ${rule.count})`,
          trigger_count: 1,
          time_window:  5,
          threshold:    rule.count,
          application_id: targetApp._id,
          created_at:   new Date(),
          last_triggered: new Date(),
          notification_channels: [{ type: 'PagerDuty', config: {} }, { type: 'Slack', config: {} }],
        });
        triggered.push(`${rule.name} (NEW, count=${cnt})`);
      }
    }

    if (triggered.length) {
      const active = await col('alerts').find({ status: 'ACTIVE' }).sort({ created_at: -1 }).toArray();
      broadcast('alerts', active);
    }

    res.json({ success: true, app: targetApp.app_name, logsInserted: count, errorCountIn5min: cnt, alertsTriggered: triggered });
  } catch (e) { console.error('Failed to run flood test:', e); res.status(500).json({ error: 'Failed to run flood test' }); }
});

// --- Analytics ---
app.get('/api/analytics/performance', async (req, res) => {
  try {
    const apps = await col('applications').find().toArray();
    const metrics = [];
    for (const app of apps) {
      const appId = app._id;
      const appIdStr = app._id.toString();
      // Match both ObjectId and string references
      const filter = { $or: [{ application_id: appId }, { application_id: appIdStr }] };
      const totalLogs = await col('log_entries').countDocuments(filter);
      const errorCount = await col('log_entries').countDocuments({ ...filter, level: 'ERROR' });
      metrics.push({
        id: appIdStr,
        appName: app.app_name,
        errorRate: totalLogs > 0 ? Math.round((errorCount / totalLogs) * 10000) / 100 : 0,
        totalLogs
      });
    }
    res.json(metrics);
  } catch (e) { console.error('Failed to fetch analytics:', e); res.status(500).json({ error: 'Failed to fetch analytics' }); }
});

// --- Triggers ---
app.post('/api/triggers/execute', async (req, res) => {
  try {
    const { triggerType, params = {} } = req.body;

    // ── 1. Aggregation Pipeline: Error Hotspot Analysis ──────────────────
    // Uses $lookup (join), $unwind, $group, $sort, $project — the full power
    // of MongoDB's aggregation framework to find which app+server combos
    // produce the most errors.
    if (triggerType === 'error_hotspot_analysis') {
      // Negative or absurd windows are meaningless; unbounded windows scan
      // the entire retention history per request.
      const rawHours = parseInt(params.hours);
      const hours = Number.isFinite(rawHours) && rawHours > 0 ? Math.min(rawHours, 720) : 48;
      // Honest clamping: a request outside the supported window is annotated
      // in the result copy rather than silently reshaped — the operator asked
      // for one window and must know they received another.
      const clampNote = (Number.isFinite(rawHours) && rawHours > 720)
        ? ` (requested ${rawHours}h — clamped to the 720h maximum)`
        : (!Number.isFinite(rawHours) || rawHours <= 0) && params.hours !== undefined
          ? ` (invalid hours value — using the 48h default)` : '';
      const since = new Date(Date.now() - hours * 3600000);
      const pipeline = [
        { $match: { level: 'ERROR', timestamp: { $gte: since } } },
        { $group: {
            _id: { app: '$application_id', server: '$server_id' },
            count: { $sum: 1 },
            latest: { $max: '$timestamp' },
            // Only the sample is ever read — $push would buffer every error
            // message in the group (unbounded memory on hot partitions).
            sampleMessage: { $first: '$message' }
        }},
        { $sort: { count: -1 } },
        { $limit: 5 },
        { $lookup: {
            from: 'applications', localField: '_id.app',
            foreignField: '_id', as: 'app'
        }},
        { $lookup: {
            from: 'servers', localField: '_id.server',
            foreignField: '_id', as: 'srv'
        }},
        { $unwind: { path: '$app', preserveNullAndEmptyArrays: true } },
        { $unwind: { path: '$srv', preserveNullAndEmptyArrays: true } },
        { $project: {
            _id: 0,
            // Honest attribution: a null reference means the log never carried
            // app/server context, a non-null reference that fails the join means
            // the entity was deleted underneath the log. Collapsing both into
            // one 'Unknown' hides the difference between noisy data and actual
            // referential damage — the same orphan-honesty standard the log
            // viewer already carries.
            application: { $cond: [
              { $eq: [{ $ifNull: ['$_id.app', null] }, null] },
              'no app context',
              { $ifNull: ['$app.app_name', '(deleted application)'] }
            ]},
            server: { $cond: [
              { $eq: [{ $ifNull: ['$_id.server', null] }, null] },
              'no server context',
              { $ifNull: ['$srv.hostname', '(deleted server)'] }
            ]},
            errorCount: '$count',
            latestError: '$latest',
            sampleMessage: '$sampleMessage'
        }}
      ];
      const hotspots = await col('log_entries').aggregate(pipeline).toArray();
      // Truncation honesty: the pipeline above is capped at the top 5, but
      // the totals must describe the whole window and the cap must be
      // disclosed — same standard the browser-local demo carries.
      const [totals] = await col('log_entries').aggregate([
        { $match: { level: 'ERROR', timestamp: { $gte: since } } },
        { $group: { _id: { app: '$application_id', server: '$server_id' }, count: { $sum: 1 } } },
        { $group: { _id: null, totalGroups: { $sum: 1 }, totalErrors: { $sum: '$count' } } }
      ]).toArray();
      const totalHotspots = totals?.totalGroups || 0;
      const totalErrors = totals?.totalErrors || 0;
      const details = hotspots.map((h, i) =>
        `#${i+1} ${h.application} @ ${h.server} → ${h.errorCount} error${h.errorCount === 1 ? '' : 's'}`
      ).join('\n');
      res.json({
        success: true,
        message: hotspots.length
          ? `Found ${totalErrors} error${totalErrors === 1 ? '' : 's'} across ${totalHotspots} hotspot${totalHotspots === 1 ? '' : 's'} in last ${hours}h${totalHotspots > 5 ? ` — top 5 of ${totalHotspots} shown` : ''}${clampNote}:\n${details}`
          : `No errors found in the last ${hours}h${clampNote}`,
        affected: totalErrors,
        data: hotspots
      });

    // ── 2. Bulk Write Transaction: Cascade Status Sync ───────────────────
    // Demonstrates bulkWrite with insertOne + updateMany in a single atomic
    // call. Finds down servers, bulk-creates alerts for each, and marks all
    // linked apps with a warning flag using $in. Shows transactional power.
    } else if (triggerType === 'cascade_status_sync') {
      const downServers = await col('servers').find({ status: { $in: ['inactive', 'maintenance'] } }).toArray();
      if (downServers.length === 0) {
        return res.json({ success: true, message: 'All servers are active — nothing to sync', affected: 0 });
      }
      const ops = [];
      const alertDocs = [];
      for (const srv of downServers) {
        const existingAlert = await col('alerts').findOne({
          message: { $regex: srv.hostname }, status: 'ACTIVE'
        });
        if (!existingAlert) {
          alertDocs.push({
            insertOne: { document: {
              alert_id: 'ALT-' + Math.random().toString(36).substr(2, 8).toUpperCase(),
              severity: srv.status === 'inactive' ? 'HIGH' : 'MEDIUM',
              status: 'ACTIVE',
              message: `Server ${srv.hostname} (${srv.ip_address}) is ${srv.status} — auto-generated by cascade sync`,
              source: 'cascade_status_sync',
              server_id: srv._id,
              created_at: new Date(),
              last_triggered: new Date(),
            }}
          });
        }
      }
      let alertsCreated = 0;
      if (alertDocs.length > 0) {
        const bulkResult = await col('alerts').bulkWrite(alertDocs);
        alertsCreated = bulkResult.insertedCount;
      }
      // Cross-collection update: tag log entries from down servers
      const serverIds = downServers.map(s => s._id);
      const tagResult = await col('log_entries').updateMany(
        { server_id: { $in: serverIds }, 'metadata.server_down': { $ne: true } },
        { $set: { 'metadata.server_down': true }, $addToSet: { tags: 'server-down' } }
      );
      res.json({
        success: true,
        message: `Synced ${downServers.length} down servers → ${alertsCreated} new alerts created, ${tagResult.modifiedCount} log entries tagged`,
        affected: alertsCreated + tagResult.modifiedCount,
        data: { downServers: downServers.map(s => s.hostname), alertsCreated, logsTagged: tagResult.modifiedCount }
      });

    // ── 3. Aggregation Pipeline: Service Health Report ───────────────────
    // Full analytics pipeline with $facet (parallel sub-pipelines), $bucket
    // for time distribution, and computed fields. Returns a rich report.
    } else if (triggerType === 'service_health_report') {
      const rawHours = parseInt(params.hours);
      const hours = Number.isFinite(rawHours) && rawHours > 0 ? Math.min(rawHours, 720) : 24;
      const since = new Date(Date.now() - hours * 3600000);
      const pipeline = [
        { $match: { timestamp: { $gte: since } } },
        { $facet: {
          byLevel: [
            { $group: { _id: '$level', count: { $sum: 1 } } },
            { $sort: { count: -1 } }
          ],
          byHour: [
            { $group: {
                _id: { $hour: '$timestamp' },
                count: { $sum: 1 },
                errors: { $sum: { $cond: [{ $eq: ['$level', 'ERROR'] }, 1, 0] } }
            }},
            { $sort: { _id: 1 } }
          ],
          topSources: [
            { $group: { _id: '$source_ip', count: { $sum: 1 } } },
            { $sort: { count: -1 } },
            { $limit: 5 }
          ],
          // Distinct-source total so the report can disclose truncation rather
          // than implying five sources is all there were.
          sourceCount: [
            { $group: { _id: '$source_ip' } },
            { $count: 'distinct' }
          ],
          errorRate: [
            { $group: {
                _id: null,
                total: { $sum: 1 },
                errors: { $sum: { $cond: [{ $eq: ['$level', 'ERROR'] }, 1, 0] } },
                warns: { $sum: { $cond: [{ $eq: ['$level', 'WARN'] }, 1, 0] } }
            }}
          ]
        }}
      ];
      const [report] = await col('log_entries').aggregate(pipeline).toArray();
      const stats = report.errorRate[0] || { total: 0, errors: 0, warns: 0 };
      const errPct = stats.total ? ((stats.errors / stats.total) * 100).toFixed(1) : 0;
      const warnPct = stats.total ? ((stats.warns / stats.total) * 100).toFixed(1) : 0;
      const levels = report.byLevel.map(l => `${l._id}: ${l.count}`).join(', ');
      const peakHour = report.byHour.reduce((max, h) => h.count > (max?.count || 0) ? h : max, null);
      const topIPs = report.topSources.map(s => `${s._id} (${s.count})`).join(', ');
      const distinctSources = report.sourceCount?.[0]?.distinct || 0;
      const truncationNote = distinctSources > 5 ? ` — 5 of ${distinctSources} distinct sources shown` : '';

      res.json({
        success: true,
        message: `${hours}h Report — ${stats.total} log${stats.total === 1 ? '' : 's'} | Error rate: ${errPct}% | Warn rate: ${warnPct}%\n` +
                 `Breakdown: ${levels}\n` +
                 `Peak hour: ${peakHour ? `${peakHour._id}:00 UTC (${peakHour.count} log${peakHour.count === 1 ? '' : 's'}, ${peakHour.errors} error${peakHour.errors === 1 ? '' : 's'})` : 'N/A'}\n` +
                 `Top IPs: ${topIPs || 'N/A'}${truncationNote}`,
        affected: stats.total,
        data: report
      });

    // ── 4. Multi-Collection Cleanup with TTL Logic ──────────────────────
    // Simulates a TTL-based cleanup procedure: deletes old DEBUG logs,
    // purges acknowledged alerts, and compacts metadata. Returns detailed
    // breakdown of what was cleaned across collections.
    } else if (triggerType === 'data_retention_cleanup') {
      // Destructive endpoints must validate explicit numeric input before
      // the first mutation. A negative day count once flipped the cutoff into
      // the future; silently substituting the default is still destructive —
      // `logDays:-5` would delete ordinary >30d DEBUG logs even though the
      // caller supplied nonsense. Omitted values may use defaults; explicit
      // invalid values must be rejected without touching any collection.
      const parseRetentionDays = (value, fallback, name) => {
        if (value === undefined || value === null || value === '') return { value: fallback };
        const n = Number(value);
        if (!Number.isFinite(n) || n < 1 || n > 3650) {
          return { error: `${name} must be a number between 1 and 3650 days` };
        }
        return { value: n };
      };
      const logDaysResult = parseRetentionDays(params.logDays, 30, 'logDays');
      if (logDaysResult.error) return res.status(400).json({ success: false, message: logDaysResult.error });
      const alertDaysResult = parseRetentionDays(params.alertDays, 7, 'alertDays');
      if (alertDaysResult.error) return res.status(400).json({ success: false, message: alertDaysResult.error });
      const logDays = logDaysResult.value;
      const alertDays = alertDaysResult.value;
      const logCutoff = new Date(Date.now() - logDays * 86400000);
      const alertCutoff = new Date(Date.now() - alertDays * 86400000);

      // Parallel cleanup across collections
      const [debugLogs, oldAlerts, orphanedLogs] = await Promise.all([
        col('log_entries').deleteMany({ level: 'DEBUG', timestamp: { $lt: logCutoff } }),
        col('alerts').deleteMany({ status: 'ACKNOWLEDGED', created_at: { $lt: alertCutoff } }),
        // Find and clean logs referencing deleted applications
        (async () => {
          const appIds = (await col('applications').find().toArray()).map(a => a._id);
          return col('log_entries').updateMany(
            { application_id: { $ne: null, $nin: appIds } },
            { $set: { 'metadata.orphaned': true }, $addToSet: { tags: 'orphaned' } }
          );
        })()
      ]);

      const summary = [
        `DEBUG logs (>${logDays}d): ${debugLogs.deletedCount} removed`,
        `Old alerts (>${alertDays}d): ${oldAlerts.deletedCount} purged`,
        `Orphaned log refs: ${orphanedLogs.modifiedCount} tagged`
      ].join('\n');
      const totalAffected = debugLogs.deletedCount + oldAlerts.deletedCount + orphanedLogs.modifiedCount;

      res.json({
        success: true,
        message: `Data retention cleanup complete:\n${summary}`,
        affected: totalAffected,
        data: { debugLogsRemoved: debugLogs.deletedCount, alertsPurged: oldAlerts.deletedCount, orphanedTagged: orphanedLogs.modifiedCount }
      });

    } else {
      res.json({ success: false, message: `Unknown trigger type: ${triggerType}` });
    }
  } catch (e) { console.error('Failed to execute trigger:', e); res.status(500).json({ error: 'Failed to execute trigger' }); }
});

// --- MongoDB Console ---
app.post('/api/mongodb/execute', async (req, res) => {
  try {
    const { command } = req.body;
    // command.match below throws on non-strings — a missing or numeric
    // command is a client error (400), not a server failure (500).
    if (typeof command !== 'string' || !command.trim()) {
      return res.status(400).json({ error: 'command is required and must be a string' });
    }
    const validCollections = ['log_entries', 'applications', 'servers', 'alerts'];

    // Anchored full-command matching: a decorated query like
    // `db.x.find().forEach(...)` or `db.x.find().limit(5)` must NOT silently
    // execute as the bare shape — the user asked for one thing and would
    // receive another with no signal. Anything beyond the exact supported
    // form is refused with guidance instead.
    const shape = (op) => new RegExp('^\\s*db\\.(\\w+)\\.' + op + '\\(\\)\\s*;?\\s*$', 'i');
    const findMatch = command.match(shape('find'));
    const findOneMatch = command.match(shape('findOne'));
    const countMatch = command.match(shape('count'));
    const looksSupported = /db\.\w+\.(find|findOne|count)\(/i.test(command);

    if (findOneMatch) {
      const cName = findOneMatch[1].toLowerCase();
      if (!validCollections.includes(cName.toLowerCase())) return res.json({ error: `Collection '${cName}' is not queryable here — the console is constrained to: ${validCollections.join(', ')}` });
      const doc = await col(cName).findOne();
      res.json({ result: doc ? [doc] : [] });
    } else if (findMatch) {
      const cName = findMatch[1].toLowerCase();
      if (!validCollections.includes(cName.toLowerCase())) return res.json({ error: `Collection '${cName}' is not queryable here — the console is constrained to: ${validCollections.join(', ')}` });
      // find() caps at 20 rows — that cap must be disclosed, or a 20-row
      // answer to a 2,000-row collection reads as the whole truth.
      const [docs, total] = await Promise.all([
        col(cName).find().limit(20).toArray(),
        col(cName).countDocuments(),
      ]);
      res.json({
        result: docs,
        ...(total > docs.length ? { truncated: true, showing: docs.length, total } : {}),
      });
    } else if (countMatch) {
      const cName = countMatch[1].toLowerCase();
      if (!validCollections.includes(cName.toLowerCase())) return res.json({ error: `Collection '${cName}' is not queryable here — the console is constrained to: ${validCollections.join(', ')}` });
      const count = await col(cName).countDocuments();
      res.json({ result: count });
    } else {
      res.json({ error: looksSupported
        ? 'Unsupported query shape — this console executes only the exact forms db.<collection>.find(), findOne(), or count() with empty parentheses; chained operations (.limit, .forEach, filters) are not interpreted and are refused rather than silently dropped'
        : 'Unsupported command. Use db.<collection>.find(), findOne(), or count()' });
    }
  } catch (e) { console.error('Failed to execute mongodb operation:', e); res.status(500).json({ error: 'Failed to execute mongodb operation' }); }
});

// --- Realtime Log Ticker ---
const TICKER_IPS = [
  '10.0.0.12', '10.0.0.45', '10.0.1.8', '172.16.0.3', '172.16.0.15',
  '192.168.1.10', '192.168.1.22', '203.0.113.42', '203.0.113.55', '198.51.100.7',
  '10.10.0.7',  '10.10.0.21',   '172.31.0.5',  '192.168.100.4', '203.0.113.18',
];

function pickWeightedLevel() {
  const r = Math.random();
  if (r < 0.60) return 'INFO';
  if (r < 0.80) return 'WARN';
  if (r < 0.95) return 'ERROR';
  return 'DEBUG';
}

function rand(arr) { return arr[Math.floor(Math.random() * arr.length)]; }
function randInt(min, max) { return Math.floor(Math.random() * (max - min + 1)) + min; }
function randMs(min, max) { return `${randInt(min, max)}ms`; }

const ERROR_STACK_TRACES = [
  `TypeError: Cannot read properties of null (reading 'id')\n    at processRequest (/app/src/middleware/auth.js:47:23)\n    at Layer.handle (/app/node_modules/express/lib/router/layer.js:95:5)\n    at next (/app/node_modules/express/lib/router/route.js:144:13)`,
  `Error: Connection timeout after 5000ms\n    at ConnectionPool.acquire (/app/src/db/pool.js:112:15)\n    at async QueryRunner.run (/app/src/db/query.js:88:22)\n    at async RequestHandler.execute (/app/src/handlers/base.js:63:5)`,
  `RangeError: Maximum call stack size exceeded\n    at JSON.stringify (<anonymous>)\n    at serializeResponse (/app/src/utils/serializer.js:34:18)\n    at Router.handleResponse (/app/src/router.js:201:9)`,
  `MongoServerError: WriteConflict error: this operation conflicted with another operation\n    at Connection.onMessage (/app/node_modules/mongodb/lib/cmap/connection.js:207:26)\n    at TLSSocket.emit (node:events:514:28)`,
  `UnhandledPromiseRejection: Circuit breaker is OPEN\n    at CircuitBreaker.execute (/app/src/resilience/circuit-breaker.js:89:13)\n    at ServiceClient.call (/app/src/clients/service.js:55:18)`,
];

function buildTickerMessage(level, appName, hostname) {
  const PATHS   = ['users/profile','orders','products','sessions','reports/daily','inventory','payments/charge','auth/refresh','webhooks/inbound','search','cart','checkout','subscriptions','notifications/push','analytics/events','files/upload','health','metrics','admin/users','oauth/token'];
  const TABLES  = ['sessions','orders','audit_logs','users','inventory','payments','notifications','subscriptions','api_keys','rate_limits','feature_flags','job_queue','cache_invalidations'];
  const TOPICS  = ['order-events','user-events','payment-events','audit-log','notifications','inventory-updates','fraud-signals','ml-predictions','dlq-orders','telemetry'];
  const QUEUES  = ['email-queue','sms-queue','webhook-queue','job-queue','retry-queue','priority-queue','dlq','batch-export-queue'];
  const SVCS    = ['PaymentService','UserService','InventoryService','SearchService','NotificationService','ReportingService','AuthService','BillingService','FraudDetectionService','RecommendationEngine','AnalyticsPipeline','CDNEdgeService'];
  const LOCKS   = ['checkout_flow','user_update','inventory_reserve','payment_process','session_create','order_submit','cache_rebuild','schema_migrate'];
  const FLAGS   = ['dark_mode','new_checkout_flow','ai_recommendations','beta_api_v3','lazy_load_images','new_dashboard','stripe_v4_migration','realtime_inventory','ab_test_pricing','fraud_v2_model'];
  const JOBS    = ['cleanup_stale_sessions','archive_old_logs','refresh_product_cache','send_digest_emails','reindex_search','rotate_api_keys','recalculate_analytics','sync_inventory_to_erp','purge_expired_tokens','backup_user_data','rebuild_search_index','generate_monthly_invoices'];
  const CIPHERS = ['TLS_AES_256_GCM_SHA384','TLS_CHACHA20_POLY1305_SHA256','ECDHE-RSA-AES128-GCM-SHA256','ECDHE-ECDSA-AES256-GCM-SHA384'];
  const DISKS   = ['/dev/sda1','/dev/nvme0n1','/dev/xvdf','/dev/sdb','/dev/nvme1n1','/mnt/data'];
  const PORTS   = [5432, 3306, 27017, 6379, 9200, 5672, 9092, 2181, 8080, 50051];
  const GQL     = ['getUser','getOrder','getProduct','getAnalytics','listNotifications','searchProducts','getUserActivity','getDashboardMetrics'];
  const DEPLOYS = ['v2.14.1','v2.14.2-rc1','v2.15.0','v2.13.8-hotfix','v3.0.0-beta.4'];
  const REGIONS = ['us-east-1','us-west-2','eu-central-1','ap-southeast-1','sa-east-1'];
  const MODELS  = ['fraud_detection_v3','churn_predictor_v2','recommendation_engine_v5','price_optimizer_v1','demand_forecast_v4'];
  const CREDS   = ['AKIA_prod_s3_writer','svc_account_payments','db_replica_read','api_gateway_jwt','ci_deploy_token'];

  const INFO = [
    // HTTP
    () => `${rand(['GET','GET','GET','POST','PUT','PATCH'])} /api/v${randInt(1,3)}/${rand(PATHS)} ${rand([200,200,200,201,204,304])} — ${randMs(8,240)} [${appName}]`,
    () => `POST /api/v2/auth/login 200 — user_id=u_${hexId()} authenticated via ${rand(['password','oauth2','sso','api_key'])} — ${randMs(22,180)}`,
    () => `DELETE /api/v1/sessions/${hexId()} 200 — session invalidated, ${randInt(1,6)} tokens revoked [${appName}]`,
    // Cache & Data
    () => `Cache hit for key ${rand(['session:user','product_catalog','rate_limit','auth_token','geo_lookup','exchange_rates'])}:${hexId()} TTL=${randInt(120,3600)}s — ${randMs(0,2)}`,
    () => `Database query executed in ${randMs(3,95)} — ${randInt(1,2000)} rows returned from ${rand(TABLES)} [${appName}]`,
    () => `Read replica selected for SELECT on ${rand(TABLES)} — primary load ${randInt(55,85)}% [${hostname}]`,
    () => `Index scan used: idx_${rand(TABLES)}_${rand(['created_at','user_id','status','updated_at'])} — ${randInt(1,200)} rows in ${randMs(1,12)}`,
    // Kafka / Queues
    () => `Kafka consumer acked offset ${randInt(1000,99999)} on partition ${randInt(0,11)} [topic: ${rand(TOPICS)}]`,
    () => `Published ${randInt(1,50)} events to ${rand(TOPICS)} — batch size ${randInt(512,8192)}B — ${randMs(2,20)}`,
    () => `Queue '${rand(QUEUES)}' drained: ${randInt(1,200)} jobs processed in ${(Math.random()*30+1).toFixed(1)}s — 0 failures`,
    // Health / Infra
    () => `Health check passed — uptime ${randInt(1,90)}d ${randInt(0,23)}h, load avg ${(Math.random()*1.5).toFixed(2)}, mem ${randInt(28,68)}% [${hostname}]`,
    () => `Auto-scaling event: +${randInt(1,3)} instances launched in ${rand(REGIONS)} — target ${randInt(4,12)} total [${appName}]`,
    () => `Deployment ${rand(DEPLOYS)} rolled out to ${randInt(20,100)}% of ${rand(REGIONS)} traffic — canary healthy`,
    () => `CDN cache purged for ${randInt(50,5000)} assets — invalidation_id=${hexId()} — propagated to ${randInt(10,22)} POPs`,
    () => `Replica sync completed — primary: ${hostname} — lag ${randMs(0,12)} — ${randInt(2,5)} secondaries OK`,
    () => `Connection pool healthy: ${randInt(5,35)}/50 active, ${randInt(0,5)} idle [${appName}]`,
    // Auth & Security
    () => `JWT token issued for user_id=u_${hexId()} — scope=${rand(['read','read:write','admin:read','billing:write'])} — exp ${rand([900,1800,3600,86400])}s`,
    () => `API key ${rand(CREDS)} rotated — old key invalidated — grace period 24h [${appName}]`,
    () => `OAuth2 token exchange succeeded — provider=${rand(['Google','GitHub','Okta','Azure AD'])} — user_id=u_${hexId()}`,
    // Scheduled Work
    () => `Scheduled job '${rand(JOBS)}' completed in ${(Math.random()*8+0.2).toFixed(1)}s — ${randInt(100,5000)} records affected`,
    () => `Cron 'billing_cycle_close' at 00:00 UTC — ${randInt(200,5000)} invoices generated — ${randInt(0,3)} failed`,
    () => `Background migration step ${randInt(1,8)}/${randInt(8,12)} done — ${randInt(100,5000)} records, lock released [${appName}]`,
    // Observability
    () => `gRPC call ${rand(SVCS)}.${rand(['Execute','Process','Validate','Fetch','Stream'])} — status OK — ${randMs(12,200)} [${appName}]`,
    () => `GraphQL ${rand(GQL)}(id=u_${hexId()}) resolved — ${randInt(3,18)} fields, depth ${randInt(1,5)} — ${randMs(5,80)}`,
    () => `Span trace_id=${hexId()}${hexId()} completed — ${randInt(2,8)} child spans — total ${randMs(40,350)} [${appName}]`,
    () => `Outgoing webhook to ${rand(['Slack','PagerDuty','Datadog','OpsGenie','Segment','Amplitude'])} delivered — HTTP 200 — ${randMs(80,400)}`,
    () => `S3 upload: ${rand(['logs','backups','exports','assets','ml-models','reports'])}/${new Date().toISOString().slice(0,10)}/${hexId()}.gz — ${(Math.random()*50+0.5).toFixed(1)}MB in ${(Math.random()*5+0.3).toFixed(1)}s`,
    // Config / Feature Flags
    () => `Config reloaded: ${randInt(1,8)} flag(s) updated — deployment_id=${hexId()} — flag '${rand(FLAGS)}' is now ${rand(['enabled','disabled'])}`,
    () => `A/B test '${rand(FLAGS)}' assigned: user_id=u_${hexId()} → variant=${rand(['control','treatment_a','treatment_b'])}`,
    // ML / AI
    () => `Model ${rand(MODELS)} inference completed — latency ${randMs(8,180)} — confidence ${(0.7+Math.random()*0.29).toFixed(3)} — batch ${randInt(1,64)}`,
    () => `ML pipeline '${rand(MODELS)}' retrain scheduled — drift score ${(Math.random()*0.4+0.05).toFixed(3)} exceeded threshold 0.2 [${appName}]`,
    // Storage / Redis
    () => `Redis SETEX ${rand(['session','rate_limit','lock','auth_token','cart'])}:${hexId()} ttl=${randInt(60,3600)} — ${(Math.random()*1.5+0.1).toFixed(2)}ms`,
    () => `TLS handshake OK with ${rand(TICKER_IPS)} — cipher ${rand(CIPHERS)} — ${randMs(2,18)}`,
    () => `Worker #${randInt(1,16)} processed ${randInt(50,2000)} jobs in ${(Math.random()*10+0.5).toFixed(1)}s — 0 failures [${appName}]`,
  ];

  const WARN = [
    // DB
    () => `Slow query: ${randMs(520,4800)} (threshold 500ms) — SELECT * FROM ${rand(TABLES)} WHERE ${rand(["expires_at < NOW()", "status = 'pending'", 'created_at < NOW()-INTERVAL 7 DAY', 'updated_at IS NULL', "level = 'ERROR' AND retried = false"])} [${appName}]`,
    () => `Connection pool nearing limit: ${randInt(43,49)}/50 in use — ${randInt(0,3)} queued — consider scaling [${appName}]`,
    () => `Long-running transaction: txn_id=${hexId()} open for ${randInt(8,60)}s on ${rand(TABLES)} — lock contention possible`,
    // Perf
    () => `Response time degraded: /api/${rand(PATHS)} ${randMs(650,2400)} (SLA 300ms) — p95 ${randMs(900,3500)} [${hostname}]`,
    () => `Memory usage ${randInt(72,89)}% — ${(Math.random()*12+4).toFixed(1)}GB/${rand([8,16,32,64])}GB heap — GC pressure increasing [${hostname}]`,
    () => `CPU spike: ${randInt(82,97)}% for >${randInt(5,30)}s on core ${randInt(0,7)} — ${rand(JOBS)} suspected [${hostname}]`,
    () => `GC pause: ${randMs(180,950)} (target <100ms) — heap after GC: ${randInt(40,78)}% — consider increasing heap [${appName}]`,
    () => `Event loop lag ${(Math.random()*80+20).toFixed(0)}ms — blocked by ${rand(['sync I/O','tight loop','large JSON parse','crypto operation'])} [${appName}]`,
    // Network / Throttle
    () => `Rate limit approaching: ${randInt(860,985)}/1000 req/min for ${rand(TICKER_IPS)} [${appName}]`,
    () => `Retry attempt ${randInt(1,2)}/3 for ${rand(SVCS)} — upstream timeout ${randInt(3000,10000)}ms — circuit half-open [${appName}]`,
    () => `WebSocket backpressure: send buffer ${randInt(1500,8000)}B — client ${rand(TICKER_IPS)} ack delta ${randMs(800,3000)}`,
    // I/O
    () => `Disk I/O wait >${randInt(20,45)}% for ${randInt(15,60)}s on ${rand(DISKS)} — iops ${randInt(800,3500)}/s [${hostname}]`,
    () => `Disk space ${randInt(78,91)}% on ${rand(DISKS)} — ${(Math.random()*20+5).toFixed(1)}GB remaining — cleanup recommended [${hostname}]`,
    // Kafka / Queues
    () => `Kafka consumer lag: ${randInt(600,11000)} msgs on ${rand(TOPICS)} partition ${randInt(0,11)} — ${randInt(1,6)} consumers behind [${appName}]`,
    () => `Dead-letter queue '${rand(QUEUES).replace('queue','dlq')}' growing: ${randInt(50,2000)} messages — investigate consumer ${appName}`,
    // Security / Cert
    () => `TLS cert expires in ${randInt(5,29)} days — CN=${appName.toLowerCase()}.api.company.com — schedule renewal`,
    () => `Suspicious login: ${randInt(5,40)} failed attempts for user_id=u_${hexId()} from ${rand(TICKER_IPS)} — account not yet locked`,
    () => `Elevated auth failures: ${randInt(100,800)} 401s in last 5m from ${rand(REGIONS)} — possible credential stuffing [${appName}]`,
    // Deployments / Config
    () => `Deployment ${rand(DEPLOYS)} health check degraded: ${randInt(1,3)}/${randInt(4,8)} instances not passing readiness probe`,
    () => `Feature flag '${rand(FLAGS)}' targeting ${randInt(30,70)}% traffic — error rate spike ${(Math.random()*5+0.5).toFixed(1)}% in treatment group`,
    // Deadlock / Lock
    () => `Deadlock risk: lock '${rand(LOCKS)}' held >${randInt(3,15)}s by txn_id=${hexId()} — ${randInt(1,5)} transactions waiting [${appName}]`,
    () => `Queue depth: ${randInt(500,4999)} msgs on '${rand(QUEUES)}' — consumers processing ${randInt(10,80)}/s — backlog growing`,
  ];

  const ERROR = [
    // Connectivity
    () => `Connection refused: ${rand(TICKER_IPS)}:${rand(PORTS)} — ${rand(['PostgreSQL','MongoDB','Redis','Kafka','Elasticsearch','RabbitMQ','Cassandra'])} unreachable — ${randInt(1,5)} retries exhausted [${appName}]`,
    () => `TCP timeout connecting to ${hostname}:${rand(PORTS)} after ${randMs(5000,30000)} — network partition suspected`,
    () => `DNS resolution failed for ${appName.toLowerCase()}-svc.${rand(REGIONS)}.internal — NXDOMAIN — service discovery broken`,
    // Memory / Process
    () => `Out of memory: ${(Math.random()*3+0.5).toFixed(1)}GB allocation failed — OOM killer sent SIGKILL to PID ${randInt(1000,9999)} [${hostname}]`,
    () => `Worker PID ${randInt(1000,9999)} crashed: exit code ${rand([1,137,139])} (${rand(['SIGKILL','SIGSEGV','SIGABRT','SIGFPE'])}) — supervisor restarting [${appName}]`,
    () => `Segmentation fault in native addon at ${appName.toLowerCase()}.node+0x${hexId()} — core dump written to /tmp/core.${randInt(1000,9999)}`,
    // HTTP / RPC
    () => `HTTP 502 Bad Gateway: upstream ${rand(SVCS)} unreachable after ${randMs(5000,30000)} — failover to secondary [${appName}]`,
    () => `HTTP 503 Service Unavailable: ${rand(SVCS)} shed load — queue depth ${randInt(5000,20000)} — try again in ${randInt(5,30)}s`,
    () => `MaxRetryError: 3/3 attempts failed for POST /api/${rand(['payments/charge','auth/verify','orders/submit','webhooks/deliver'])} — DLQ created [${appName}]`,
    () => `gRPC UNAVAILABLE: ${rand(SVCS)} — deadline exceeded after ${randMs(10000,30000)} — ${randInt(1,5)} in-flight requests cancelled`,
    // Auth / Security
    () => `JWT verification failed: ${rand(['signature mismatch','token expired','issuer invalid','audience mismatch'])} — request from ${rand(TICKER_IPS)} blocked [${appName}]`,
    () => `Credential leak detected: secret matching pattern ${rand(CREDS)} found in log output — alert raised, secret rotation required`,
    () => `Brute-force lockout: user_id=u_${hexId()} locked after ${randInt(5,20)} failures — IP ${rand(TICKER_IPS)} added to blocklist`,
    // DB
    () => `Transaction rolled back: deadlock on ${rand(TABLES)} — txn_id=${hexId()} — ${randInt(1,4)} concurrent transactions affected`,
    () => `Database failover triggered: primary ${hostname} unresponsive for ${randMs(5000,15000)} — promoting replica`,
    () => `Schema migration ${hexId()} failed at step ${randInt(1,5)}: ALTER TABLE ${rand(TABLES)} — constraint violation — rollback complete`,
    // Cache
    () => `Redis connection lost on ${hostname} — ${randInt(1,5)}/10 reconnect attempt — cache miss storm: ${randInt(500,5000)} req/s hitting DB`,
    () => `Cache stampede: ${randInt(100,2000)} concurrent requests for key ${rand(['product_catalog','session_data','exchange_rates'])} — TTL expired simultaneously`,
    // Queues
    () => `Unhandled exception in worker #${randInt(1,8)}: TypeError: Cannot read properties of null (reading '${rand(['id','name','status','data','config','payload'])}') [${appName}]`,
    () => `Circuit breaker OPEN: ${rand(SVCS)} — ${randInt(3,10)} failures in ${randInt(30,120)}s window — ${randInt(100,2000)} req/s blocked [${appName}]`,
    () => `Queue overflow: ${randInt(10001,50000)} msgs on ${rand(QUEUES)} — ${randInt(100,5000)} messages dropped — backpressure critical [${appName}]`,
    // Infra
    () => `SSL handshake failed with ${rand(TICKER_IPS)}: ${rand(['certificate expired','self-signed cert','weak cipher rejected','SNI mismatch'])}`,
    () => `Kubernetes liveness probe failed ${randInt(2,5)}x on ${hostname} — pod marked Unhealthy — eviction scheduled in ${randInt(30,120)}s`,
    () => `Node ${hostname} NotReady: kubelet heartbeat missing for ${randInt(2,8)}m — ${randInt(2,15)} pods rescheduling`,
    // ML
    () => `Model ${rand(MODELS)} inference failed: input shape (${randInt(1,8)}, ${randInt(128,2048)}) incompatible with expected (${randInt(1,8)}, ${randInt(128,2048)}) [${appName}]`,
  ];

  const DEBUG = [
    () => `Cache miss: key=${rand(['product_catalog','user_prefs','session_data','geo_ip','exchange_rates'])}_v${randInt(1,5)} — DB fallback ${randMs(8,80)} [${appName}]`,
    () => `Feature flag '${rand(FLAGS)}' → ${rand(['true','false'])} for u_${hexId()} via ${rand(['bucket_hash','user_segment','geo_rule','manual_override'])} — ${randMs(0,3)}`,
    () => `Mutex '${rand(LOCKS)}' acquired by thread-${randInt(1,32)} — waited ${randMs(0,12)} — budget 200ms, used ${randMs(0,8)}`,
    () => `Event loop lag ${(Math.random()*12+0.3).toFixed(1)}ms — normal range — tick #${randInt(100000,9999999)} [${hostname}]`,
    () => `Serialized ${randInt(10,5000)} records → JSON ${randInt(1,500)}KB in ${(Math.random()*8+0.2).toFixed(1)}ms [${appName}]`,
    () => `Span trace_id=${hexId()}${hexId()} → sampled=true, ${randInt(2,8)} spans, parent_id=${hexId()} [${appName}]`,
    () => `SQL plan: index scan on ${rand(TABLES)} using idx_${rand(['created_at','user_id','status','server_id'])} — est. rows ${randInt(1,500)} [${appName}]`,
    () => `HTTP response compression: ${randInt(20,200)}KB → ${randInt(5,50)}KB (${randInt(60,85)}% ratio) via ${rand(['gzip','br','deflate'])} [${appName}]`,
    () => `Dependency injection resolved ${randInt(5,30)} beans in ${(Math.random()*5+0.1).toFixed(1)}ms — ${randInt(0,2)} lazy, ${randInt(1,10)} eager [${appName}]`,
    () => `Proto deserialization: ${randInt(1,200)} ${rand(['PaymentEvent','UserEvent','OrderEvent','AuditEntry'])} messages — ${(Math.random()*3+0.1).toFixed(2)}ms total`,
    () => `Pagination cursor decoded: page ${randInt(1,50)}, limit ${rand([20,50,100])}, sort ${rand(['created_at:-1','score:-1','updated_at:-1'])} [${appName}]`,
    () => `Token bucket refilled: ${appName} consumer at ${randInt(500,1000)}/1000 tokens — window reset in ${randInt(1,60)}s`,
  ];

  return rand({ INFO, WARN, ERROR, DEBUG }[level])();
}

async function startLogTicker() {
  let apps = [], servers = [];
  const refresh = async () => {
    try {
      apps    = await col('applications').find().toArray();
      servers = await col('servers').find().toArray();
    } catch (_) {}
  };
  await refresh();
  setInterval(refresh, 60000);

  // Called after every tick. Counts logs per app in last 5 min and upserts alerts.
  const checkThresholds = async (appId) => {
    const since = new Date(Date.now() - 5 * 60 * 1000);
    let alerted = false;
    for (const rule of THRESHOLD_RULES) {
      const cnt = await col('log_entries').countDocuments({
        application_id: appId,
        level: rule.level,
        timestamp: { $gte: since },
      });
      if (cnt < rule.count) continue;

      const existing = await col('alerts').findOne({ application_id: appId, alert_name: rule.name, status: 'ACTIVE' });
      if (existing) {
        await col('alerts').updateOne(
          { _id: existing._id },
          { $inc: { trigger_count: 1 }, $set: { last_triggered: new Date(), condition: `${rule.level} count=${cnt} in last 5 min (threshold ≥ ${rule.count})` } }
        );
      } else {
        const channels = rand([['PagerDuty','Slack'],['OpsGenie'],['Datadog','Teams'],['Email','Slack'],['PagerDuty']]);
        await col('alerts').insertOne({
          alert_id:     'ALT-' + hexId().toUpperCase(),
          alert_name:   rule.name,
          description:  rule.desc,
          severity:     rule.severity,
          status:       'ACTIVE',
          source:       'threshold_check',
          rule_name:    `${rule.count}+ ${rule.level} logs from same app within 5 min`,
          condition:    `${rule.level} count=${cnt} in last 5 min (threshold ≥ ${rule.count})`,
          trigger_count: 1,
          time_window:  5,
          threshold:    rule.count,
          application_id: appId,
          created_at:   new Date(),
          last_triggered: new Date(),
          notification_channels: channels.map(c => ({ type: c, config: {} })),
        });
      }
      alerted = true;
    }
    return alerted;
  };

  const tick = async () => {
    if (!apps.length || !servers.length) return;
    const app    = rand(apps);
    const server = rand(servers);
    const level  = pickWeightedLevel();
    const msg    = buildTickerMessage(level, app.app_name, server.hostname);
    const doc = {
      log_id:         'LOG-' + hexId(),
      timestamp:      new Date(),
      level,
      message:        msg,
      source_ip:      rand(TICKER_IPS),
      application_id: app._id,
      server_id:      server._id,
      stack_trace:    level === 'ERROR' && Math.random() < 0.55 ? rand(ERROR_STACK_TRACES) : null,
      tags:           ['realtime', ...(level === 'ERROR' ? ['auto-alert'] : [])],
      metadata:       { auto_generated: true, ticker: true },
    };
    await col('log_entries').insertOne(doc);
    const recent = await col('log_entries').find().sort({ timestamp: -1 }).limit(10).toArray();
    broadcast('logs', recent);

    // Check thresholds for this app and fire alerts if exceeded
    const alerted = await checkThresholds(app._id);
    if (alerted) {
      const active = await col('alerts').find({ status: 'ACTIVE' }).sort({ created_at: -1 }).toArray();
      broadcast('alerts', active);
    }
  };

  const scheduleNext = () => {
    setTimeout(async () => {
      try { await tick(); } catch (_) {}
      scheduleNext();
    }, randInt(3000, 8000));
  };
  scheduleNext();
  console.log('Log ticker started — emitting every 3-8s');
}

// --- Automatic log retention ---
// The ticker emits a log every 3-8s (~15k/day) and retention previously only
// ran when someone manually fired the data_retention_cleanup trigger — the
// demo database grew without bound until the free-tier 512MB filled and the
// product died. Cap the collection at the newest 50k entries hourly; DEBUG
// noise older than a day is pruned too, mirroring the manual trigger.
const LOG_RETENTION_CAP = 50000;
async function enforceLogRetention() {
  try {
    const debugCutoff = new Date(Date.now() - 24 * 60 * 60 * 1000);
    const debugResult = await col('log_entries').deleteMany({ level: 'DEBUG', timestamp: { $lt: debugCutoff } });
    const total = await col('log_entries').countDocuments();
    let capped = 0;
    if (total > LOG_RETENTION_CAP) {
      const cutoffDoc = await col('log_entries')
        .find()
        .sort({ timestamp: -1 })
        .skip(LOG_RETENTION_CAP)
        .limit(1)
        .project({ timestamp: 1 })
        .next();
      if (cutoffDoc) {
        capped = (await col('log_entries').deleteMany({ timestamp: { $lt: cutoffDoc.timestamp } })).deletedCount || 0;
      }
    }
    const alertCutoff = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
    const alertResult = await col('alerts').deleteMany({ status: 'ACKNOWLEDGED', created_at: { $lt: alertCutoff } });
    const removed = (debugResult.deletedCount || 0) + capped + (alertResult.deletedCount || 0);
    if (removed) console.log(`Retention sweep: removed ${debugResult.deletedCount || 0} old DEBUG log(s), ${capped} over-cap log(s), ${alertResult.deletedCount || 0} stale acknowledged alert(s)`);
  } catch (err) {
    console.error('Retention sweep error:', err.message);
  }
}

let retentionStarted = false;
function startRetentionSweep() {
  if (retentionStarted) return;
  retentionStarted = true;
  const initial = setTimeout(enforceLogRetention, 2 * 60 * 1000);
  const interval = setInterval(enforceLogRetention, 60 * 60 * 1000);
  initial.unref?.();
  interval.unref?.();
}

// --- WebSocket schedulers ---
setInterval(async () => {
  try {
    const logs = await col('log_entries').find().sort({ timestamp: -1 }).limit(5).toArray();
    broadcast('logs', logs);
  } catch (_) {}
}, 5000);

setInterval(async () => {
  try {
    const [applications, servers, totalLogs, activeAlerts, recentErrors] = await Promise.all([
      col('applications').countDocuments(),
      col('servers').countDocuments(),
      col('log_entries').countDocuments(),
      col('alerts').countDocuments({ status: 'ACTIVE' }),
      col('log_entries').countDocuments({ level: 'ERROR', timestamp: { $gte: new Date(Date.now() - 86400000) } }),
    ]);
    broadcast('dashboard', { applications, servers, totalLogs, activeAlerts, recentErrors });
  } catch (_) {}
}, 10000);

// --- Migrate string timestamps to BSON Date ---
async function migrateTimestamps() {
  const docs = await col('log_entries').find({ timestamp: { $type: 'string' } }).toArray();
  if (docs.length === 0) return;
  const bulk = col('log_entries').initializeUnorderedBulkOp();
  for (const d of docs) {
    const dt = new Date(d.timestamp);
    if (!isNaN(dt.getTime())) {
      bulk.find({ _id: d._id }).updateOne({ $set: { timestamp: dt } });
    }
  }
  const result = await bulk.execute();
  console.log(`Migrated ${result.modifiedCount} string timestamps to Date objects`);
}

// --- Production frontend ---
// Serve the built Vite dashboard when it exists beside the backend. This keeps
// local development unchanged while allowing one-process deployments.
const frontendDistPath = path.join(__dirname, '..', 'frontend', 'dist');
if (fs.existsSync(path.join(frontendDistPath, 'index.html'))) {
  app.use(express.static(frontendDistPath));
  app.get('*', (req, res, next) => {
    if (req.path.startsWith('/api/')) return next();
    res.sendFile(path.join(frontendDistPath, 'index.html'));
  });
}

// --- Start ---
connectDB().then(async () => {
  await migrateTimestamps();
  await startLogTicker();
  startRetentionSweep();
  server.listen(PORT, () => {
    console.log(`RTLMS Backend running on http://localhost:${PORT}`);
  });
}).catch(err => {
  console.error('Failed to connect to MongoDB:', err.message);
  process.exit(1);
});
