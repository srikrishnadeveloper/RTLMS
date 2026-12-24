import test from 'node:test'
import assert from 'node:assert/strict'

const store = new Map()
globalThis.localStorage = {
  getItem: key => store.get(key) ?? null,
  setItem: (key, value) => store.set(key, String(value)),
  removeItem: key => store.delete(key),
}

const { demoApi } = await import('./src/demo-api.js')

test('error hotspot analysis counts digit-exact and ignores out-of-window and non-error logs', async () => {
  await demoApi.dashboard()
  const key = 'rtlms.browser-local-demo.v5'
  const state = JSON.parse(localStorage.getItem(key))
  const app = state.applications[0]
  const server = state.servers[0]
  const now = Date.now()
  state.log_entries = [
    { _id: 'e1', level: 'ERROR', timestamp: new Date(now - 3600_000).toISOString(), application_id: app._id, server_id: server._id, message: 'in-window-1' },
    { _id: 'e2', level: 'ERROR', timestamp: new Date(now - 7200_000).toISOString(), application_id: app._id, server_id: server._id, message: 'in-window-2' },
    { _id: 'e3', level: 'INFO', timestamp: new Date(now - 3600_000).toISOString(), application_id: app._id, server_id: server._id, message: 'not-an-error' },
    { _id: 'e4', level: 'ERROR', timestamp: new Date(now - 100 * 3600_000).toISOString(), application_id: app._id, server_id: server._id, message: 'out-of-window' },
  ]
  state.alerts = []
  localStorage.setItem(key, JSON.stringify(state))

  const result = await demoApi.trigger({ triggerType: 'error_hotspot_analysis', params: { hours: '48' } })
  assert.equal(result.success, true)
  const hotspot = result.data.find(h => h.application === app.app_name)
  assert.ok(hotspot, 'hotspot for the app exists')
  assert.equal(hotspot.errorCount, 2, 'exactly the two in-window ERROR logs count — not the INFO, not the stale one')
  assert.equal(hotspot.sampleMessage, 'in-window-1', 'sample is the latest in-window error')
})

test('cascade status sync is idempotent — never duplicates an active alert for the same server', async () => {
  await demoApi.dashboard()
  const key = 'rtlms.browser-local-demo.v5'
  const state = JSON.parse(localStorage.getItem(key))
  state.servers[0].status = 'inactive'
  state.alerts = []
  localStorage.setItem(key, JSON.stringify(state))

  const first = await demoApi.trigger({ triggerType: 'cascade_status_sync', params: {} })
  const mid = JSON.parse(localStorage.getItem(key))
  const countAfterFirst = mid.alerts.filter(a => a.status === 'ACTIVE').length
  const second = await demoApi.trigger({ triggerType: 'cascade_status_sync', params: {} })
  const after = JSON.parse(localStorage.getItem(key))
  const countAfterSecond = after.alerts.filter(a => a.status === 'ACTIVE').length

  assert.ok(countAfterFirst >= 1, 'first sync raises an alert for the down server')
  assert.equal(countAfterSecond, countAfterFirst, 'second sync creates no duplicates — a repeated trigger must not flood the alert panel')
})

test('hotspot headline never understates — errors beyond the top-5 display cap still count', async () => {
  await demoApi.dashboard()
  const key = 'rtlms.browser-local-demo.v5'
  const state = JSON.parse(localStorage.getItem(key))
  const now = Date.now()
  state.log_entries = []
  for (let i = 0; i < 7; i += 1) {
    state.log_entries.push({ _id: `x${i}`, level: 'ERROR', timestamp: new Date(now - 3600_000).toISOString(), application_id: `app-probe-${i}`, server_id: `srv-probe-${i}`, message: `probe-${i}` })
  }
  state.alerts = []
  localStorage.setItem(key, JSON.stringify(state))
  const result = await demoApi.trigger({ triggerType: 'error_hotspot_analysis', params: { hours: '48' } })
  // 7 real in-window errors across 7 hotspots; display caps at 5 — but the
  // headline must count all 7. Understatement is the dangerous direction in
  // an incident-operations tool.
  assert.equal(result.affected, 7, 'headline counts every in-window error, not just displayed hotspots')
  assert.equal(result.data.length, 5, 'display still caps at five')
  assert.match(result.message, /top 5 of 7 shown/, 'truncation is disclosed honestly')
})

test('report window discloses truncation when distinct sources exceed the top-5 cap', async () => {
  // Probe-first methodology: before the fix this message named five IPs and
  // stayed silent about the rest — in an incident report, invisible sources
  // are invisible attackers/hosts. The label now carries the honest fraction.
  await demoApi.dashboard()
  const key = 'rtlms.browser-local-demo.v5'
  const state = JSON.parse(localStorage.getItem(key))
  const app = state.applications[0]
  const server = state.servers[0]
  const now = Date.now()
  state.log_entries = Array.from({ length: 8 }, (_, i) => ({
    _id: `ip${i}`, level: 'INFO', timestamp: new Date(now - 1800_000).toISOString(),
    application_id: app._id, server_id: server._id, message: `probe ${i}`, source_ip: `10.0.0.${i}`,
  }))
  state.alerts = []
  localStorage.setItem(key, JSON.stringify(state))
  const res = await demoApi.trigger({ triggerType: 'service_health_report', params: { hours: '1' } })
  assert.equal(res.success, true)
  assert.match(res.message, /5 of 8 distinct sources shown/, res.message)
})

test('report window stays silent about truncation when all sources fit', async () => {
  await demoApi.dashboard()
  const key = 'rtlms.browser-local-demo.v5'
  const state = JSON.parse(localStorage.getItem(key))
  const app = state.applications[0]
  const server = state.servers[0]
  state.log_entries = Array.from({ length: 3 }, (_, i) => ({
    _id: `ip${i}`, level: 'INFO', timestamp: new Date(Date.now() - 1800_000).toISOString(),
    application_id: app._id, server_id: server._id, message: `probe ${i}`, source_ip: `10.0.0.${i}`,
  }))
  state.alerts = []
  localStorage.setItem(key, JSON.stringify(state))
  const res = await demoApi.trigger({ triggerType: 'service_health_report', params: { hours: '1' } })
  assert.equal(res.success, true)
  assert.ok(!res.message.includes('distinct sources shown'), res.message)
})

test('hotspot analysis: orphaned references render honest attribution — never ambiguous Unknown', async () => {
  await demoApi.dashboard()
  const key = 'rtlms.browser-local-demo.v5'
  const state = JSON.parse(localStorage.getItem(key))
  const server = state.servers[0]
  const now = Date.now()
  // an error referencing an application that does not exist in state — as if
  // the app was deleted underneath the log — plus one never-linked error
  state.log_entries = [
    { _id: 'o1', level: 'ERROR', timestamp: new Date(now - 3600_000).toISOString(), application_id: 'app-does-not-exist', server_id: server._id, message: 'orphaned-reference-error' },
    { _id: 'o2', level: 'ERROR', timestamp: new Date(now - 3600_000).toISOString(), application_id: null, server_id: null, message: 'never-linked-error' },
  ]
  state.alerts = []
  localStorage.setItem(key, JSON.stringify(state))

  const result = await demoApi.trigger({ triggerType: 'error_hotspot_analysis', params: { hours: '48' } })
  const orphanRow = result.data.find(h => h.sampleMessage === 'orphaned-reference-error')
  assert.ok(orphanRow, 'orphaned group present')
  assert.equal(orphanRow.application, '(deleted application)')
  const unlinkedRow = result.data.find(h => h.sampleMessage === 'never-linked-error')
  assert.ok(unlinkedRow, 'unlinked group present')
  assert.equal(unlinkedRow.application, 'no app context')
  assert.equal(unlinkedRow.server, 'no server context')
  // and neither collapses into the old ambiguity
  assert.ok(!result.data.some(h => h.application === 'Unknown'), 'no row renders ambiguous Unknown')
})
