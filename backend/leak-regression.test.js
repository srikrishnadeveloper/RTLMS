import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';

// Error-leakage regression: internal Mongo/infrastructure error text must
// never reach dashboard clients verbatim. The class was fixed once across
// 21 endpoints — this scan is the durable protection. It enumerates ANY
// catch-variable spelling (err/error/e — the single-letter variant is what
// evaded two prior fleet-wide sweeps) in response construction.

test('server.js never echoes raw error text in responses', () => {
  const src = fs.readFileSync(path.join(import.meta.dirname, 'server.js'), 'utf8');
  const violations = [];
  src.split('\n').forEach((line, i) => {
    if (!/\b(err|error|e)\.message\b/.test(line)) return;
    if (/console\.(error|warn|log)/.test(line) && !/res\.(status|json|send)/.test(line)) return;
    if (/^\s*(\/\/|\*)/.test(line)) return;
    if (/res\.(status|json|send)/.test(line) && /(err|error|e)\.message/.test(line)) {
      violations.push(`server.js:${i + 1}: ${line.trim()}`);
    }
  });
  assert.deepEqual(violations, [], violations.join('\n'));
});
