// Regression pin: the dashboard overview aggregation grouped servers by
// `$datacenter`, a field server documents never carry (they carry `region`),
// so serversByDatacenter was permanently null-keyed. Surfaced by the
// demo/backend shape-diff harness 2026-12-25.
import test from 'node:test'
import assert from 'node:assert/strict'

const BASE = 'http://localhost:8080/api'

test('serversByDatacenter is keyed by real regions, never null', async () => {
  const res = await fetch(`${BASE}/dashboard/overview`)
  assert.equal(res.status, 200)
  const body = await res.json()
  assert.ok(Array.isArray(body.serversByDatacenter), 'distribution present')
  assert.ok(body.serversByDatacenter.length > 0, 'harness seeds servers')
  for (const row of body.serversByDatacenter) {
    assert.notEqual(row.datacenter, null, 'null key means the aggregation reads a nonexistent field')
    assert.equal(typeof row.datacenter, 'string')
    assert.ok(row.datacenter.length > 0)
    assert.ok(row.count >= 1)
  }
  // digit-exact against the server collection itself
  const servers = await (await fetch(`${BASE}/servers`)).json()
  const expected = {}
  for (const s of servers) {
    const key = s.region || 'unknown'
    expected[key] = (expected[key] || 0) + 1
  }
  const actual = Object.fromEntries(body.serversByDatacenter.map((r) => [r.datacenter, r.count]))
  for (const [region, count] of Object.entries(expected)) {
    assert.equal(actual[region], count, `region ${region} count must match the server collection exactly`)
  }
})
