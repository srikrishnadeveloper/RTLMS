// Stream-window scope disclosure pin — the signal strip's level counts describe
// only the visible stream window (<=64 streamed logs), but they sit directly
// under "N indexed events". Without a scope label they read as a distribution
// of the whole index — verified live 2026-12-24: window counts 2/9/9/0 against
// true totals 110/20/23/1. The disclosure copy must survive.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'fs';

const dashboard = readFileSync(new URL('./src/tabs/Dashboard.jsx', import.meta.url), 'utf8');

test('signal scale discloses its window scope next to the counts', () => {
  assert.ok(
    dashboard.includes('visible stream window'),
    'signal-strip level counts must carry window-scope disclosure copy'
  );
});

test('scope disclosure renders inside the signal scale, not orphaned elsewhere', () => {
  const scaleIdx = dashboard.indexOf('rtlms-signal-scale');
  const copyIdx = dashboard.indexOf('visible stream window');
  assert.ok(scaleIdx !== -1 && copyIdx > scaleIdx, 'disclosure must follow the scale opening');
  const closeIdx = dashboard.indexOf('</div>', copyIdx);
  assert.ok(closeIdx > copyIdx, 'disclosure must live inside the scale container');
});
