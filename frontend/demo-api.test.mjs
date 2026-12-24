import test from 'node:test'
import assert from 'node:assert/strict'

const store = new Map()
globalThis.localStorage = {
  getItem: key => store.get(key) ?? null,
  setItem: (key, value) => store.set(key, String(value)),
  removeItem: key => store.delete(key),
}

const { demoApi } = await import('./src/demo-api.js')

test('browser-local retention cleanup follows the backend TTL contract selectively', async () => {
  const key = 'rtlms.browser-local-demo.v5'
  await demoApi.dashboard()
  const state = JSON.parse(localStorage.getItem(key))

  const debug = state.log_entries.find(log => log.level === 'DEBUG')
  assert.ok(debug, 'seeded demo should include DEBUG telemetry')

  state.log_entries.unshift(
    { ...debug, _id: 'test-old-debug', timestamp: new Date(Date.now() - 45 * 86_400_000).toISOString(), level: 'DEBUG' },
    { ...debug, _id: 'test-recent-debug', timestamp: new Date().toISOString(), level: 'DEBUG' },
    { ...state.log_entries[0], _id: 'test-orphan', application_id: 'deleted-application', tags: ['test'], metadata: { boundary: 'test' } },
  )
  state.alerts.push(
    { _id: 'test-old-acknowledged-alert', status: 'ACKNOWLEDGED', created_at: new Date(Date.now() - 20 * 86_400_000).toISOString() },
    { _id: 'test-active-alert', status: 'ACTIVE', created_at: new Date(Date.now() - 20 * 86_400_000).toISOString() },
  )
  localStorage.setItem(key, JSON.stringify(state))
  localStorage.setItem('unrelated-review-preference', 'keep')

  const result = await demoApi.trigger({
    triggerType: 'data_retention_cleanup',
    params: { logDays: '30', alertDays: '7' },
  })
  const next = JSON.parse(localStorage.getItem(key))
  const orphan = next.log_entries.find(log => log._id === 'test-orphan')

  assert.equal(result.success, true)
  assert.equal(result.affected, 3)
  assert.deepEqual(result.data, { debugLogsRemoved: 1, alertsPurged: 1, orphanedTagged: 1 })
  assert.match(result.message, /DEBUG logs \(>30d\): 1 removed/)
  assert.match(result.message, /Old alerts \(>7d\): 1 purged/)
  assert.match(result.message, /Orphaned log refs: 1 tagged/)

  assert.equal(next.log_entries.some(log => log._id === 'test-old-debug'), false)
  assert.equal(next.log_entries.some(log => log._id === 'test-recent-debug'), true)
  assert.equal(next.alerts.some(alert => alert._id === 'test-old-acknowledged-alert'), false)
  assert.equal(next.alerts.some(alert => alert._id === 'test-active-alert'), true)
  assert.equal(orphan?.metadata?.orphaned, true)
  assert.equal(orphan?.tags?.includes('orphaned'), true)
  assert.equal(localStorage.getItem('unrelated-review-preference'), 'keep')
})

const KEY = 'rtlms.browser-local-demo.v5'

async function freshState() {
  store.delete(KEY)
  await demoApi.dashboard()
  return JSON.parse(localStorage.getItem(KEY))
}

function saveState(state) {
  localStorage.setItem(KEY, JSON.stringify(state))
}

test('browser-local runbooks compute real hotspot, cascade and health evidence', async () => {
  const state = await freshState()
  const now = Date.now()
  for (let i = 0; i < 20; i += 1) {
    state.log_entries.unshift({
      ...state.log_entries[0],
      _id: `parity-hot-${i}`,
      timestamp: new Date(now - i * 1000).toISOString(),
      level: 'ERROR',
      message: 'semantic parity hotspot marker',
      application_id: 'app-catalog',
      server_id: 'srv-db-01',
      tags: ['test'],
      metadata: { test: true },
    })
  }
  for (let i = 0; i < 100; i += 1) {
    state.log_entries.push({
      ...state.log_entries[0],
      _id: `parity-old-${i}`,
      timestamp: new Date(now - (48 + i) * 3_600_000).toISOString(),
      level: 'INFO',
      message: 'old outside health window',
      application_id: 'app-api-gateway',
      server_id: 'srv-prod-01',
      tags: ['test-old'],
      metadata: { test_old: true },
    })
  }
  saveState(state)

  const hotspot = await demoApi.trigger({ triggerType: 'error_hotspot_analysis', params: { hours: '1' } })
  assert.equal(hotspot.success, true)
  assert.equal(hotspot.data[0].application, 'ProductCatalog')
  assert.equal(hotspot.data[0].server, 'prod-db-01')
  assert.equal(hotspot.data[0].errorCount, 20)
  assert.match(hotspot.message, /last 1h/)
  assert.match(hotspot.message, /#1 ProductCatalog @ prod-db-01 → 20 errors/)

  const maintenanceLogs = state.log_entries.filter(log => log.server_id === 'srv-stage-01').length
  assert.ok(maintenanceLogs > 0)
  const cascade = await demoApi.trigger({ triggerType: 'cascade_status_sync', params: {} })
  assert.equal(cascade.success, true)
  assert.equal(cascade.data.downServers.join(','), 'staging-node-01')
  assert.equal(cascade.data.alertsCreated, 1)
  assert.equal(cascade.data.logsTagged, maintenanceLogs)
  let next = JSON.parse(localStorage.getItem(KEY))
  assert.equal(next.alerts.filter(alert => alert.source === 'cascade_status_sync').length, 1)
  assert.equal(next.log_entries.filter(log => log.server_id === 'srv-stage-01' && log.metadata?.server_down === true).length, maintenanceLogs)

  const secondCascade = await demoApi.trigger({ triggerType: 'cascade_status_sync', params: {} })
  assert.equal(secondCascade.data.alertsCreated, 0)
  assert.equal(secondCascade.data.logsTagged, 0)
  assert.equal(secondCascade.affected, 0)

  const expectedHealthTotal = next.log_entries.filter(log => new Date(log.timestamp).getTime() >= Date.now() - 3_600_000).length
  const health = await demoApi.trigger({ triggerType: 'service_health_report', params: { hours: '1' } })
  assert.equal(health.success, true)
  assert.equal(health.affected, expectedHealthTotal)
  assert.equal(health.data.errorRate[0].total, expectedHealthTotal)
  assert.match(health.message, new RegExp(`1h Report — ${expectedHealthTotal} logs`))
  assert.ok(expectedHealthTotal < next.log_entries.length, 'out-of-window records must be excluded')
})

test('browser-local writes enforce backend validation and deletion retention truth', async () => {
  await freshState()

  await assert.rejects(
    demoApi.generateLog({ message: 'pin-test', level: 'NONSENSE' }),
    /Invalid level; must be one of DEBUG, INFO, WARN, ERROR, CRITICAL/,
  )
  await assert.rejects(
    demoApi.generateLog({ message: 'x'.repeat(4001) }),
    /Message too long \(max 4000 chars\)/,
  )
  await assert.rejects(
    demoApi.generateLog({ message: '   ' }),
    /Message is required/,
  )
  const valid = await demoApi.generateLog({ message: 'pin-valid', level: 'warn' })
  assert.equal(valid.log.level, 'WARN')

  await assert.rejects(demoApi.createApp({ app_name: '  ' }), /app_name is required/)
  await assert.rejects(demoApi.createServer({ hostname: '  ' }), /hostname is required/)
  const app = await demoApi.createApp({ app_name: '  RetentionWitness  ', environment: 'test', server_ids: [] })
  assert.equal(app.app_name, 'RetentionWitness')
  const server = await demoApi.createServer({ hostname: '  retention-host  ', status: 'active', environment: 'test' })
  assert.equal(server.hostname, 'retention-host')

  for (const bad of ['$where', 'meta.nested', '__proto__', 'constructor']) {
    await assert.rejects(demoApi.updateApp(app._id, { [bad]: 'injected' }), new RegExp(`Field name not allowed`), `demo app update must reject ${bad}`)
    await assert.rejects(demoApi.updateServer(server._id, { [bad]: 'injected' }), new RegExp(`Field name not allowed`), `demo server update must reject ${bad}`)
  }
  const updated = await demoApi.updateApp(app._id, { status: 'degraded', ignoredNull: null })
  assert.equal(updated.status, 'degraded')
  assert.equal('ignoredNull' in updated, false, 'browser-local demo must mirror backend null-skipping update semantics')

  await demoApi.generateLog({ message: 'retained witness one', applicationId: app._id, serverId: server._id })
  await demoApi.generateLog({ message: 'retained witness two', applicationId: app._id, serverId: server._id })
  const deleted = await demoApi.deleteApp(app._id)
  assert.equal(deleted.success, true)
  assert.equal(deleted.retainedLogs, 2)
  const next = JSON.parse(localStorage.getItem(KEY))
  assert.equal(next.applications.some(item => item._id === app._id), false)
  assert.equal(next.log_entries.filter(log => log.application_id === app._id).length, 2)
})

test('browser-local retention cleanup rejects invalid day windows before mutation', async () => {
  const state = await freshState()
  state.log_entries.unshift({
    ...state.log_entries[0],
    _id: 'invalid-retention-witness',
    timestamp: new Date(Date.now() - 45 * 86_400_000).toISOString(),
    level: 'DEBUG',
    message: 'invalid retention witness',
  })
  saveState(state)
  const before = localStorage.getItem(KEY)
  for (const params of [
    { logDays: -5, alertDays: 7 },
    { logDays: 30, alertDays: 0 },
    { logDays: 3651, alertDays: 7 },
    { logDays: 'not-a-number', alertDays: 7 },
  ]) {
    const result = await demoApi.trigger({ triggerType: 'data_retention_cleanup', params })
    assert.equal(result.success, false)
    assert.match(result.message, /between 1 and 3650/)
    assert.equal(localStorage.getItem(KEY), before, 'invalid input must not mutate browser-local state')
  }
})

// --- Silent-no-op parity pin: acknowledging or dismissing a NONEXISTENT alert
// must fail honestly (the backend throws a 404 detail; the demo must carry the
// same contract) — a silent success tells the operator an alert was handled
// when nothing happened.
test('acknowledgeAlert refuses nonexistent ids honestly', async () => {
  localStorage.removeItem(KEY)
  await assert.rejects(() => demoApi.acknowledgeAlert('no-such-alert-id'), /alert not found/)
})

test('dismissAlert refuses nonexistent ids honestly', async () => {
  localStorage.removeItem(KEY)
  await assert.rejects(() => demoApi.dismissAlert('no-such-alert-id'), /alert not found/)
})

test('acknowledgeAlert on a real alert still succeeds', async () => {
  localStorage.removeItem(KEY)
  const list = await demoApi.alerts()
  if (!list.length) return // fixture may legitimately have no alerts — nothing to verify
  const result = await demoApi.acknowledgeAlert(list[0]._id)
  assert.equal(result.success, true)
})

// --- Strict-typing parity pin: non-string input must earn the honest
// validation error, not a raw TypeError crashing inside .trim()/.toUpperCase().
test('generateLog refuses numeric message with the honest validation error', async () => {
  localStorage.removeItem(KEY)
  await assert.rejects(() => demoApi.generateLog({ message: 42 }), /must be a string/)
})

test('generateLog refuses object message honestly', async () => {
  localStorage.removeItem(KEY)
  await assert.rejects(() => demoApi.generateLog({ message: {} }), /must be a string/)
})

test('generateLog refuses numeric level honestly', async () => {
  localStorage.removeItem(KEY)
  await assert.rejects(() => demoApi.generateLog({ message: 'valid message', level: 3 }), /level must be a string/)
})

// --- Coercion-garbage + silent-no-op parity pins
test('createApp refuses object app_name — no [object Object] garbage', async () => {
  localStorage.removeItem(KEY)
  await assert.rejects(() => demoApi.createApp({ app_name: {} }), /must be a string/)
})

test('createServer refuses object hostname honestly', async () => {
  localStorage.removeItem(KEY)
  await assert.rejects(() => demoApi.createServer({ hostname: [] }), /must be a string/)
})

test('deleteServer refuses nonexistent ids honestly', async () => {
  localStorage.removeItem(KEY)
  await assert.rejects(() => demoApi.deleteServer('no-such-server'), /Not found/)
})

test('deleteServer on a real server reports retainedLogs', async () => {
  localStorage.removeItem(KEY)
  const servers = await demoApi.servers()
  if (!servers.length) return
  const result = await demoApi.deleteServer(servers[0]._id)
  assert.equal(result.success, true)
  assert.equal(typeof result.retainedLogs, 'number')
})

test('inverse-link maintenance: creating an app with server_ids back-populates server app_ids', async () => {
  localStorage.removeItem(KEY)
  const servers = await demoApi.servers()
  const target = servers[0]
  const created = await demoApi.createApp({ app_name: 'link-check-app', environment: 'staging', server_ids: [target._id] })
  const after = await demoApi.servers()
  const linked = after.find(s => (s._id?.toString?.() ?? s._id) === (target._id?.toString?.() ?? target._id))
  assert.ok((linked.app_ids || []).includes(created._id), 'server must reference the app back — the backend maintains this inverse')
})

test('inverse-link maintenance: updateApp re-derives rather than appends', async () => {
  localStorage.removeItem(KEY)
  const servers = await demoApi.servers()
  const [s1, s2] = servers
  const created = await demoApi.createApp({ app_name: 'relink-check', environment: 'staging', server_ids: [s1._id] })
  await demoApi.updateApp(created._id, { server_ids: [s2._id] })
  const after = await demoApi.servers()
  const first = after.find(s => (s._id?.toString?.() ?? s._id) === (s1._id?.toString?.() ?? s1._id))
  const second = after.find(s => (s._id?.toString?.() ?? s._id) === (s2._id?.toString?.() ?? s2._id))
  assert.ok(!(first.app_ids || []).includes(created._id), 'old server must drop the inverse reference')
  assert.ok((second.app_ids || []).includes(created._id), 'new server must gain it')
})

test('seed coherence: every app server_id has a matching inverse app_id on the server', async () => {
  localStorage.removeItem(KEY)
  const apps = await demoApi.apps()
  const servers = await demoApi.servers()
  const serverByIds = new Map(servers.map(s => [(s._id?.toString?.() ?? s._id), s]))
  for (const app of apps) {
    for (const sid of app.server_ids || []) {
      const server = serverByIds.get(sid?.toString?.() ?? sid)
      assert.ok(server, `server ${sid} exists`)
      assert.ok((server.app_ids || []).includes(app._id), `${app.app_name} links ${server.hostname} but the inverse is missing — fixture incoherence`)
    }
  }
})

test('createServer uses region, never the nonexistent datacenter field', async () => {
  localStorage.removeItem(KEY)
  const created = await demoApi.createServer({ hostname: 'parity-host', environment: 'staging', status: 'active' })
  assert.ok('region' in created, 'region present')
  assert.ok(!('datacenter' in created), 'datacenter is a field real server documents never carry')
})

test('deleteApp cleans inverse references — no dangling app_ids on servers', async () => {
  localStorage.removeItem(KEY)
  const servers = await demoApi.servers()
  const created = await demoApi.createApp({ app_name: 'delete-inverse-check', environment: 'staging', server_ids: [servers[0]._id] })
  await demoApi.deleteApp(created._id)
  const after = await demoApi.servers()
  for (const srv of after) {
    assert.ok(!(srv.app_ids || []).includes(created._id), `${srv.hostname} still back-references the deleted app — dangling inverse`)
  }
})
