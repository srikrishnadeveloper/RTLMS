// Demo-realism regression pin — repeated byte-identical millisecond durations
// are the fabrication tell in a live ops feed: real systems never produce
// (1180ms) three times in a row. The 2026-12-24 fixes jittered the live-tick
// templates and spread the payment-storm seed durations; these probes pin
// both so a revert fails the suite.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';

const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
};

let demoApi, demoTick, KEY;
before(async () => {
  const mod = await import('./src/demo-api.js');
  demoApi = mod.demoApi;
  demoTick = mod.demoTick;
  KEY = 'rtlms.browser-local-demo.v3';
  await demoApi.dashboard();
});

const readState = () => JSON.parse(store.get(KEY));

test('seed payment-storm entries carry a duration spread, never one repeated value', () => {
  const state = readState();
  const storm = state.log_entries.filter((l) => l.message.includes('/api/payments'));
  assert.ok(storm.length >= 10, 'seed storm fixture present');
  const durations = new Set(storm.map((l) => l.message.match(/\((\d+)ms\)/)?.[1]));
  assert.ok(
    durations.size >= storm.length * 0.6,
    `durations too uniform: ${durations.size} distinct across ${storm.length} entries`,
  );
});

test('live ticks never emit byte-identical numeric values across repetitions', () => {
  const before30 = [];
  for (let i = 0; i < 40; i += 1) demoTick();
  const state = readState();
  const recent = state.log_entries.slice(-40);
  // group by message shape (digits stripped) — within each shape the exact
  // numeric values must vary
  const shapes = new Map();
  for (const l of recent) {
    const shape = l.message.replace(/\d+/g, '#');
    if (!shapes.has(shape)) shapes.set(shape, []);
    shapes.get(shape).push(l.message);
  }
  for (const [shape, msgs] of shapes) {
    if (msgs.length < 3) continue;
    // Pure-text shapes (no digits at all) repeating verbatim is realistic —
    // real systems emit identical circuit-breaker/heartbeat lines. The
    // fabrication tell is numeric uniformity: durations, ids or percentages
    // that never vary across repetitions.
    if (!/\d/.test(msgs[0])) continue;
    const distinct = new Set(msgs);
    assert.ok(
      distinct.size > 1,
      `shape "${shape.slice(0, 50)}" emitted ${msgs.length} byte-identical copies`,
    );
  }
});
