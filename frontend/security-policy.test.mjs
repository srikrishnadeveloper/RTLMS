import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const viteConfig = readFileSync(join(here, 'vite.config.js'), 'utf8');

test('meta CSP is parser-visible before active content', () => {
  assert.match(viteConfig, /injectTo: 'head-prepend'/, 'CSP must use Vite head-prepend injection');
});

test('same-origin connect policy preserves the fullstack API and websocket boundary', () => {
  assert.match(viteConfig, /connect-src 'self'/, 'backend serving the frontend uses same-origin /api and /ws');
});

test('dirty working-tree builds do not masquerade as exact commits', () => {
  assert.match(viteConfig, /git status --porcelain/, 'build identity must inspect dirty tree state');
  assert.match(viteConfig, /-dirty/, 'dirty builds must carry a visible dirty marker');
  assert.match(viteConfig, /\.timestamp-/, 'Vite temporary config bundles must not count as user dirt');
});
