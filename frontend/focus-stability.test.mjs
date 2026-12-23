// Static source guards for the modal focus-stability fix. The regression —
// the focus-management effect depending on the fresh-closure onClose prop,
// re-firing per keystroke and stealing focus mid-keypress — made the
// registration forms effectively untypeable. If someone "simplifies" the
// ref indirection away, these pins fail before it ships.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
const here = dirname(fileURLToPath(import.meta.url));
const read = (p) => readFileSync(join(here, p), 'utf8');

test('Modal tracks onClose in a ref instead of depending on the fresh closure', () => {
  const src = read('src/tabs/Dashboard.jsx') + read('src/App.jsx');
  // wherever Modal lives, the stabilization pattern must exist
  const modalFile = ['src/tabs/Dashboard.jsx', 'src/App.jsx', 'src/tabs/CrudOps.jsx']
    .map((f) => { try { return read(f); } catch { return ''; } })
    .find((content) => content.includes('function Modal'));
  assert.ok(modalFile, 'Modal component not found in expected locations');
  assert.match(modalFile, /onCloseRef\.current\s*=\s*onClose/,
    'onClose must be tracked in a ref — removing this reintroduces per-keystroke focus theft');
  // the focus effect must NOT list onClose in its dependency array
  const effectDeps = modalFile.match(/useEffect\([\s\S]{0,600}?\),\s*\[([^\]]*)\]/);
  if (effectDeps) {
    assert.ok(!/\bonClose\b/.test(effectDeps[1]),
      `focus effect must not depend on raw onClose, deps were: ${effectDeps[1]}`);
  }
});
