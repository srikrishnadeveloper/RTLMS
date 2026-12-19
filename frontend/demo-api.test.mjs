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
  const key = 'rtlms.browser-local-demo.v3'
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
