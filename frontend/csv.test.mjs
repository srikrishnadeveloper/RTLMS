import { test } from 'node:test'
import assert from 'node:assert'
import { logsToCsv } from './src/utils/csv.js'

const apps = [{ _id: 'a1', app_name: 'payments-api' }]
const servers = [{ _id: 's1', hostname: 'prod-web-01' }]

test('csv: basic row resolves app/server names', () => {
  const csv = logsToCsv([{ timestamp: '2026-12-21T10:00:00Z', level: 'ERROR', application_id: 'a1', server_id: 's1', message: 'boom' }], apps, servers)
  const lines = csv.split('\r\n')
  assert.strictEqual(lines[0], 'timestamp,level,application,server,message')
  assert.strictEqual(lines[1], '2026-12-21T10:00:00.000Z,ERROR,payments-api,prod-web-01,boom')
})

test('csv: commas, quotes, newlines escaped per RFC 4180', () => {
  const csv = logsToCsv([{ timestamp: '2026-12-21T10:00:00Z', level: 'ERROR', application_id: 'x', server_id: 'x', message: 'fail, "bad"\nline2' }], apps, servers)
  assert.ok(csv.includes('"fail, ""bad""\nline2"'), `got: ${csv}`)
})

test('csv: unknown ids resolve to empty strings not undefined', () => {
  const csv = logsToCsv([{ timestamp: null, level: 'INFO', application_id: 'zzz', server_id: 'zzz', message: null }], apps, servers)
  const data = csv.split('\r\n')[1]
  assert.strictEqual(data, ',INFO,,,')
})

test('csv: spreadsheet formula-leading operational text is neutralized', () => {
  const csv = logsToCsv([
    { timestamp: '2026-12-21T10:00:00Z', level: 'ERROR', application_id: 'a1', server_id: 's1', message: '=HYPERLINK("https://evil.example","click")' },
    { timestamp: '2026-12-21T10:00:00Z', level: 'WARN', application_id: 'a1', server_id: 's1', message: '+cmd calc' },
    { timestamp: '2026-12-21T10:00:00Z', level: 'INFO', application_id: 'a1', server_id: 's1', message: '@danger' },
  ], apps, servers)
  assert.ok(csv.includes(`"'=HYPERLINK(""https://evil.example"",""click"")"`), `got: ${csv}`)
  assert.ok(csv.includes(",'+cmd calc"), `got: ${csv}`)
  assert.ok(csv.includes(",'@danger"), `got: ${csv}`)
})

test('csv: malformed legacy timestamp does not break export', () => {
  const csv = logsToCsv([{ timestamp: 'not-a-date', level: 'INFO', application_id: 'x', server_id: 'x', message: 'kept' }], apps, servers)
  assert.strictEqual(csv.split('\r\n')[1], 'not-a-date,INFO,,,kept')
})
