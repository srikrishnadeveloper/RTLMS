import { test } from 'node:test';
import assert from 'node:assert';
import { readFileSync } from 'fs';

// Structural pin for the 2026-12-24 honesty-label contrast class: the labels
// communicating that integrations are simulated must themselves be readable.
const src = readFileSync(new URL('./src/tabs/Dashboard.jsx', import.meta.url), 'utf8');

test('simulated caption never regresses to slate-500 (4.48:1 failure)', () => {
  assert.ok(!src.includes('text-slate-500 italic">simulated'), 'caption must stay slate-600 or darker');
});

test('illustrative channel badges never re-introduce the opacity blend', () => {
  assert.ok(!src.includes('border-dashed opacity-75 ${cc.bg}'), 'opacity blending on tinted badges fails contrast');
});
