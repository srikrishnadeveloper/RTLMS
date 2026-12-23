// Orphan-honesty pin: logs whose application/server was deleted must render
// '(deleted application)' / '(deleted server)' — never a bare meaningless
// ObjectId hex. Verified live in production 2026-12-24; this pin guards the
// derivation against regression-by-revert.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))

test('LogManagement renders honest orphan references, never raw ObjectIds', () => {
  const src = fs.readFileSync(path.join(here, 'src', 'tabs', 'LogManagement.jsx'), 'utf8')
  assert.match(src, /\(deleted application\)/, 'application orphan copy missing')
  assert.match(src, /\(deleted server\)/, 'server orphan copy missing')
  // the fallback must key on the id still being present — a missing name with
  // no id at all is an unknown reference, not a known-deleted one
  assert.match(src, /appName \|\| \(l\.application_id/, 'application orphan derivation missing')
  assert.match(src, /srvName \|\| \(l\.server_id/, 'server orphan derivation missing')
})
