import test from 'node:test'
import assert from 'node:assert'
import { readFileSync } from 'node:fs'

test('runbook visual running state is per-trigger, not a single scalar', () => {
  const source = readFileSync(new URL('./src/tabs/Triggers.jsx', import.meta.url), 'utf8')
  assert.match(source, /useState\(\(\) => new Set\(\)\)/)
  assert.match(source, /runningIds\.has\(t\.id\)/)
  assert.match(source, /next\.delete\(trigger\.id\)/)
  assert.doesNotMatch(source, /setRunning\(null\)/)
})
