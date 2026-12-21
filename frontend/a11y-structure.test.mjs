// Static source guards for the accessibility primitives this app ships.
// The mirror deployment serves whatever main contains — if someone edits
// the skip link or reduced-motion CSS out, these pins fail before it ships.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const read = (p) => readFileSync(join(here, p), 'utf8');

test('skip-navigation link is present in the app shell', () => {
  const app = read('src/App.jsx');
  assert.match(app, /skip-link/, 'skip-link class missing from App.jsx');
  assert.match(app, /#main-content/, 'skip link must target #main-content');
});

test('main landmark carries the skip target id', () => {
  const app = read('src/App.jsx');
  assert.match(app, /id="main-content"/, 'main element missing id="main-content"');
});

test('skip target is focusable — id without tabIndex strands activation on <body>', () => {
  // Production-proven defect class: an anchor target without tabIndex={-1}
  // never receives focus, so the skip link scrolls but keyboard users stay
  // stranded in the navigation shell.
  const app = read('src/App.jsx');
  assert.match(app, /id="main-content"[^>]*tabIndex/, 'main#main-content missing tabIndex={-1} — skip activation cannot move focus');
});

test('skip-link focus styles exist in the stylesheet', () => {
  const css = read('src/index.css');
  assert.match(css, /\.skip-link:focus-visible/, 'skip-link focus-visible style missing');
});

test('reduced-motion protection is present', () => {
  const css = read('src/index.css');
  assert.match(css, /prefers-reduced-motion/, 'prefers-reduced-motion media query missing');
});

test('error boundary is mounted at the app root', () => {
  const main = read('src/main.jsx');
  assert.match(main, /ErrorBoundary/, 'ErrorBoundary not mounted in main.jsx');
});

test('horizontally scrollable regions are keyboard-focusable (axe scrollable-region-focusable)', () => {
  // axe-proven in production: the mobile stats strip and stack-trace pre
  // scrolled on touch but stranded keyboard users entirely.
  const dashboard = read('src/tabs/Dashboard.jsx');
  assert.match(dashboard, /overflow-x-auto[^>]*tabIndex=\{0\}/, 'stats strip focusable');
  assert.match(dashboard, /aria-label="Incident statistics"/, 'stats strip named');
  const logs = read('src/tabs/LogManagement.jsx');
  assert.match(logs, /whitespace-pre-wrap" tabIndex=\{0\}/, 'stack trace scroll region focusable');
});

test('mobile connection state keeps an explicit demo/live boundary label', () => {
  // Production mobile audit: hiding the whole text left only a wifi glyph, so
  // small screens no longer disclosed that the static host is browser-local.
  const app = read('src/App.jsx');
  assert.match(app, /rtlms-connection-full/, 'full connection label missing');
  assert.match(app, /rtlms-connection-short/, 'short mobile connection label missing');
  assert.match(app, /ws\.demo \? 'demo' : 'live'/, 'short label must distinguish demo from live');
  const css = read('src/index.css');
  assert.match(css, /@media \(max-width: 520px\)[\s\S]*?\.rtlms-connection-full \{ display: none; \}/, 'mobile full label must collapse');
  assert.match(css, /@media \(max-width: 520px\)[\s\S]*?\.rtlms-connection-short \{ display: inline; \}/, 'mobile short label must remain visible');
  assert.match(css, /@media \(max-width: 520px\)[\s\S]*?\.rtlms-header-row \{ height: auto; flex-wrap: wrap/, 'mobile header must wrap instead of clipping controls');
  assert.match(css, /@media \(max-width: 520px\)[\s\S]*?\.rtlms-nav \{ order: 3; width: 100%/, 'mobile nav must occupy its own row');
  assert.match(css, /@media \(max-width: 520px\)[\s\S]*?\.rtlms-nav-button span \{ display: none; \}/, 'mobile nav labels must collapse so the brand does not truncate');
  assert.match(app, /flex items-center gap-3 shrink-0/, 'brand lockup must not shrink into truncated text');
});
