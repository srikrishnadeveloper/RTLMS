export const STATIC_DEMO = typeof window !== 'undefined' && (
  window.location.hostname.endsWith('.vercel.app') || import.meta.env.VITE_RTLMS_STATIC_DEMO === '1'
)

const KEY = 'rtlms.browser-local-demo.v3'
const nowIso = () => new Date().toISOString()
const hex = () => Math.random().toString(16).slice(2, 10)
const copy = value => JSON.parse(JSON.stringify(value))

const serverSeed = [
  { _id: 'srv-prod-01', hostname: 'prod-server-01', environment: 'production', status: 'active', datacenter: 'ap-south-1a' },
  { _id: 'srv-prod-02', hostname: 'prod-server-02', environment: 'production', status: 'active', datacenter: 'ap-south-1a' },
  { _id: 'srv-db-01', hostname: 'prod-db-01', environment: 'production', status: 'active', datacenter: 'ap-south-1b' },
  { _id: 'srv-edge-01', hostname: 'edge-cache-01', environment: 'production', status: 'active', datacenter: 'edge-pop' },
  { _id: 'srv-stage-01', hostname: 'staging-node-01', environment: 'staging', status: 'maintenance', datacenter: 'ap-south-1c' },
]

const appSeed = [
  { _id: 'app-api-gateway', app_name: 'APIGateway', environment: 'production', tech_stack: ['node', 'express', 'redis'], server_ids: ['srv-prod-01', 'srv-prod-02'] },
  { _id: 'app-user-auth', app_name: 'UserAuth', environment: 'production', tech_stack: ['node', 'jwt', 'mongodb'], server_ids: ['srv-prod-01', 'srv-db-01'] },
  { _id: 'app-payments', app_name: 'PaymentService', environment: 'production', tech_stack: ['node', 'stripe', 'queue'], server_ids: ['srv-prod-02', 'srv-db-01'] },
  { _id: 'app-catalog', app_name: 'ProductCatalog', environment: 'production', tech_stack: ['react', 'cdn', 'search'], server_ids: ['srv-prod-01', 'srv-edge-01'] },
  { _id: 'app-notify', app_name: 'NotificationEngine', environment: 'staging', tech_stack: ['worker', 'smtp', 'websockets'], server_ids: ['srv-prod-02', 'srv-stage-01'] },
  { _id: 'app-recommend', app_name: 'RecommendationEngine', environment: 'production', tech_stack: ['python', 'ml', 'mongodb'], server_ids: ['srv-prod-01', 'srv-db-01'] },
]

const messages = {
  INFO: [
    ['APIGateway', 'HTTP GET /api/users → 200 OK in 42ms'],
    ['UserAuth', 'User user_4821 logged in from 10.0.1.5'],
    ['ProductCatalog', 'Cache HIT for key "catalog:featured" (TTL 1840s remaining)'],
    ['NotificationEngine', 'Email notification sent to ops+17@company.internal (template: digest)'],
    ['RecommendationEngine', 'Metrics snapshot exported — 384 metrics flushed to Prometheus'],
    ['PaymentService', 'Payment intent reconciliation completed — 92 records checked'],
  ],
  WARN: [
    ['APIGateway', 'Rate limit warning: user user_1932 at 87% of daily quota'],
    ['UserAuth', 'JWT token near expiry for user user_8821 — auto-refresh attempted'],
    ['ProductCatalog', 'Cache MISS rate above threshold (63%) — warming cache now'],
    ['PaymentService', 'Retry #2 for external API "bank-gateway" (last error: timeout)'],
    ['RecommendationEngine', 'Slow query detected: 812ms for db.log_entries.find() — consider index'],
  ],
  ERROR: [
    ['APIGateway', 'HTTP POST /api/payments → 500 Internal Server Error (1220ms)'],
    ['UserAuth', 'Authentication failed for user "user_7301" — invalid token signature'],
    ['PaymentService', 'Payment gateway timeout after 3000ms — transaction TXN-9AF1 rolled back'],
    ['RecommendationEngine', 'Circuit breaker OPEN for service "feature-store" — failing fast'],
  ],
  DEBUG: [
    ['APIGateway', 'Middleware "requestId" processing request req-61af92c1'],
    ['UserAuth', 'SQL generated: SELECT * FROM sessions WHERE id = \'sess_421\'' ],
    ['ProductCatalog', 'Cache key resolved: "catalog:featured" → "assets:91bc22aa"'],
    ['NotificationEngine', 'WebSocket frame received: op=1 length=812b'],
  ],
}

const traces = [
  'Error: Payment gateway timeout\n    at PaymentService.authorize (PaymentService.js:188:17)\n    at async CheckoutController.capture (CheckoutController.js:74:9)',
  'MongoServerError: E11000 duplicate key error collection: rtlms.sessions\n    at Connection.onMessage (mongodb/lib/cmap/connection.js:207:26)',
  'TypeError: Cannot destructure property \'data\' of \'undefined\'\n    at processResponse (apiClient.js:88:12)\n    at async fetchMetrics (MetricsService.js:221:18)',
]

function seededLogs(apps, servers) {
  const levels = [
    ...Array(42).fill('INFO'), ...Array(24).fill('DEBUG'),
    ...Array(20).fill('WARN'), ...Array(14).fill('ERROR'),
  ]
  const out = []
  const now = Date.now()
  for (let i = 0; i < levels.length; i += 1) {
    const level = levels[i]
    const templates = messages[level]
    const [appName, message] = templates[i % templates.length]
    const app = apps.find(item => item.app_name === appName) || apps[i % apps.length]
    const server = servers[(i + (appName.length % servers.length)) % servers.length]
    out.push({
      _id: `log-seed-${i}`,
      log_id: `LOG-${(9100 + i).toString(16).toUpperCase()}`,
      timestamp: new Date(now - (i * 7 + (i % 5)) * 60_000).toISOString(),
      level,
      message,
      source_ip: ['10.0.0.1', '10.0.1.5', '172.16.0.3', '203.0.113.42'][i % 4],
      application_id: app._id,
      server_id: server._id,
      stack_trace: level === 'ERROR' ? traces[i % traces.length] : null,
      tags: [level.toLowerCase(), appName.toLowerCase(), 'browser-local-demo'],
      metadata: {
        service: app.app_name,
        host: server.hostname,
        duration_ms: 18 + ((i * 37) % 1600),
        request_id: `req-${hex()}`,
        env: app.environment,
        demo_boundary: 'browser-local static demo',
      },
    })
  }
  for (let i = 0; i < 12; i += 1) {
    const app = apps.find(item => item.app_name === 'PaymentService') || apps[0]
    const server = servers[i % 2]
    out[i] = {
      ...out[i],
      timestamp: new Date(now - (i + 1) * 20_000).toISOString(),
      level: 'ERROR',
      message: 'HTTP POST /api/payments → 500 Internal Server Error (1180ms)',
      application_id: app._id,
      server_id: server._id,
      stack_trace: traces[0],
      tags: ['error', 'payments', 'browser-local-demo'],
      metadata: { ...out[i].metadata, service: app.app_name, host: server.hostname, error_code: `E${5100 + i}` },
    }
  }
  return out
}

function seedState() {
  const servers = copy(serverSeed)
  const apps = copy(appSeed)
  const logs = seededLogs(apps, servers)
  const alerts = [
    {
      _id: 'alert-payment-storm', alert_id: 'ALT-PS01', alert_name: 'Error Spike',
      description: '10+ errors from the same app in 5 minutes — payment traffic is failing fast',
      severity: 'HIGH', status: 'ACTIVE', source: 'threshold-engine',
      rule_name: '10+ ERROR logs from same app within 5 min', condition: 'ERROR count=12 in last 5 min (threshold ≥ 10)',
      trigger_count: 2, time_window: 5, threshold: 10, application_id: 'app-payments',
      created_at: new Date(Date.now() - 11 * 60_000).toISOString(), last_triggered: new Date(Date.now() - 3 * 60_000).toISOString(),
      notification_channels: [{ type: 'PagerDuty', config: {} }, { type: 'Slack', config: {} }],
    },
    {
      _id: 'alert-cache-warn', alert_id: 'ALT-CC02', alert_name: 'Cache Saturation',
      description: 'Cache miss rate stayed above the operating envelope for three consecutive checks',
      severity: 'MEDIUM', status: 'ACTIVE', source: 'threshold-engine',
      rule_name: 'cache miss rate > 55% for 15 min', condition: 'cache miss rate=63% (threshold > 55%)',
      trigger_count: 1, time_window: 15, threshold: 55, application_id: 'app-catalog',
      created_at: new Date(Date.now() - 26 * 60_000).toISOString(), last_triggered: new Date(Date.now() - 7 * 60_000).toISOString(),
      notification_channels: [{ type: 'Slack', config: {} }, { type: 'Datadog', config: {} }],
    },
  ]
  return { version: 1, applications: apps, servers, log_entries: logs, alerts, created_at: nowIso() }
}

function read() {
  try {
    const raw = localStorage.getItem(KEY)
    if (!raw) {
      const seeded = seedState()
      localStorage.setItem(KEY, JSON.stringify(seeded))
      return seeded
    }
    const parsed = JSON.parse(raw)
    if (!Array.isArray(parsed.applications) || !Array.isArray(parsed.log_entries)) throw new Error('bad demo state')
    return parsed
  } catch {
    const seeded = seedState()
    localStorage.setItem(KEY, JSON.stringify(seeded))
    return seeded
  }
}

function write(state) {
  localStorage.setItem(KEY, JSON.stringify(state))
  return state
}

function mutate(fn) {
  const state = read()
  const result = fn(state)
  write(state)
  return result
}

const sortLogs = logs => [...logs].sort((a, b) => new Date(b.timestamp) - new Date(a.timestamp))
const activeAlerts = alerts => alerts.filter(alert => alert.status === 'ACTIVE').sort((a, b) => new Date(b.created_at) - new Date(a.created_at))
const idEq = (a, b) => a?.toString() === b?.toString()

export function demoSnapshot() {
  const state = read()
  return {
    dashboard: demoDashboard(),
    logs: sortLogs(state.log_entries).slice(0, 10),
    alerts: activeAlerts(state.alerts),
  }
}

export function demoDashboard() {
  const state = read()
  const cutoff = Date.now() - 86_400_000
  const byDc = Object.values(state.servers.reduce((acc, server) => {
    const key = server.datacenter || 'unknown'
    acc[key] ||= { datacenter: key, count: 0 }
    acc[key].count += 1
    return acc
  }, {}))
  return {
    applications: state.applications.length,
    servers: state.servers.length,
    totalLogs: state.log_entries.length,
    activeAlerts: activeAlerts(state.alerts).length,
    recentErrors: state.log_entries.filter(log => log.level === 'ERROR' && new Date(log.timestamp).getTime() >= cutoff).length,
    serversByDatacenter: byDc,
  }
}

export function addDemoLog(input = {}) {
  return mutate(state => {
    const app = state.applications.find(item => idEq(item._id, input.applicationId)) || state.applications[0]
    const server = state.servers.find(item => idEq(item._id, input.serverId)) || state.servers.find(item => app.server_ids?.includes(item._id)) || state.servers[0]
    const doc = {
      _id: `log-${Date.now().toString(36)}-${hex()}`,
      log_id: `LOG-${hex().toUpperCase()}`,
      timestamp: nowIso(),
      level: input.level || 'INFO',
      message: input.message || 'Synthetic browser-local telemetry event',
      source_ip: input.sourceIp || '127.0.0.1',
      application_id: input.applicationId || app?._id || null,
      server_id: input.serverId || server?._id || null,
      stack_trace: input.stackTrace || (input.level === 'ERROR' ? traces[0] : null),
      tags: input.tags || ['browser-local-demo'],
      metadata: { demo_boundary: 'browser-local static demo', ...(input.metadata || {}) },
    }
    state.log_entries.unshift(doc)
    state.log_entries = sortLogs(state.log_entries).slice(0, 500)
    return doc
  })
}

function removeAlertReferences(state, appId) {
  state.alerts = state.alerts.filter(alert => !idEq(alert.application_id, appId))
}

export const demoApi = {
  dashboard: async () => demoDashboard(),
  recentLogs: async (limit = 50) => sortLogs(read().log_entries).slice(0, limit),
  logsByLevel: async () => Object.entries(read().log_entries.reduce((acc, log) => {
    acc[log.level] = (acc[log.level] || 0) + 1
    return acc
  }, {})).map(([_id, count]) => ({ _id, count })),
  filterLogs: async (params = {}) => {
    const q = (params.search || '').toLowerCase()
    return sortLogs(read().log_entries).filter(log => {
      if (params.level && log.level !== params.level) return false
      if (params.application && !idEq(log.application_id, params.application)) return false
      if (params.server && !idEq(log.server_id, params.server)) return false
      if (params.startDate && new Date(log.timestamp) < new Date(params.startDate)) return false
      if (params.endDate && new Date(log.timestamp) > new Date(params.endDate)) return false
      if (q && !log.message.toLowerCase().includes(q)) return false
      return true
    }).slice(0, 100)
  },
  generateLog: async body => {
    if (!body.message?.trim()) throw new Error('Message is required')
    const log = addDemoLog(body)
    return { success: true, log }
  },
  apps: async () => copy(read().applications),
  createApp: async body => mutate(state => {
    const doc = { ...body, _id: `app-${hex()}`, created_at: nowIso() }
    state.applications.push(doc)
    return copy(doc)
  }),
  updateApp: async (id, body) => mutate(state => {
    const index = state.applications.findIndex(item => idEq(item._id, id))
    if (index < 0) throw new Error('Not found')
    state.applications[index] = { ...state.applications[index], ...body, _id: state.applications[index]._id }
    return copy(state.applications[index])
  }),
  deleteApp: async id => mutate(state => {
    state.applications = state.applications.filter(item => !idEq(item._id, id))
    removeAlertReferences(state, id)
    return { success: true }
  }),
  servers: async () => copy(read().servers),
  createServer: async body => mutate(state => {
    const doc = { ...body, _id: `srv-${hex()}`, datacenter: body.datacenter || 'browser-local' }
    state.servers.push(doc)
    return copy(doc)
  }),
  updateServer: async (id, body) => mutate(state => {
    const index = state.servers.findIndex(item => idEq(item._id, id))
    if (index < 0) throw new Error('Not found')
    state.servers[index] = { ...state.servers[index], ...body, _id: state.servers[index]._id }
    return copy(state.servers[index])
  }),
  deleteServer: async id => mutate(state => {
    state.servers = state.servers.filter(item => !idEq(item._id, id))
    state.applications = state.applications.map(app => ({ ...app, server_ids: (app.server_ids || []).filter(serverId => !idEq(serverId, id)) }))
    return { success: true }
  }),
  alerts: async () => copy(activeAlerts(read().alerts)),
  acknowledgeAlert: async id => mutate(state => {
    state.alerts = state.alerts.map(alert => idEq(alert._id, id) ? { ...alert, status: 'ACKNOWLEDGED', acknowledged_at: nowIso() } : alert)
    return { success: true }
  }),
  dismissAlert: async id => mutate(state => {
    state.alerts = state.alerts.map(alert => idEq(alert._id, id) ? { ...alert, status: 'DISMISSED', dismissed_at: nowIso() } : alert)
    return { success: true }
  }),
  acknowledgeAll: async () => mutate(state => {
    state.alerts = state.alerts.map(alert => alert.status === 'ACTIVE' ? { ...alert, status: 'ACKNOWLEDGED', acknowledged_at: nowIso() } : alert)
    return { success: true }
  }),
  performance: async () => {
    const state = read()
    return state.applications.map(app => {
      const logs = state.log_entries.filter(log => idEq(log.application_id, app._id))
      const errors = logs.filter(log => log.level === 'ERROR').length
      return { id: app._id, appName: app.app_name, totalLogs: logs.length, errorRate: logs.length ? Math.round(errors / logs.length * 10000) / 100 : 0 }
    })
  },
  trigger: async body => {
    const state = read()
    const type = body.triggerType
    if (type === 'error_hotspot_analysis') {
      const errors = state.log_entries.filter(log => log.level === 'ERROR').length
      return { success: true, message: `Browser-local aggregation completed: ${errors} error events grouped across ${state.applications.length} applications. PaymentService remains the primary hotspot.`, affected: errors }
    }
    if (type === 'cascade_status_sync') {
      const down = state.servers.filter(server => server.status !== 'active').length
      return { success: true, message: `Browser-local sync inspected ${state.servers.length} servers and tagged telemetry touching ${down} non-active node${down === 1 ? '' : 's'}.`, affected: down }
    }
    if (type === 'service_health_report') {
      return { success: true, message: `Browser-local $facet-style report produced level distribution, hourly density, top source IPs and per-service error rates for ${state.log_entries.length} indexed events.`, affected: state.log_entries.length }
    }
    if (type === 'data_retention_cleanup') {
      return mutate(state => {
        const logDays = parseInt(body.params?.logDays) || 30
        const alertDays = parseInt(body.params?.alertDays) || 7
        const logCutoff = Date.now() - logDays * 86_400_000
        const alertCutoff = Date.now() - alertDays * 86_400_000

        const beforeLogCount = state.log_entries.length
        state.log_entries = state.log_entries.filter(log => !(
          log.level === 'DEBUG' && new Date(log.timestamp).getTime() < logCutoff
        ))
        const debugLogsRemoved = beforeLogCount - state.log_entries.length

        const beforeAlertCount = state.alerts.length
        state.alerts = state.alerts.filter(alert => !(
          alert.status === 'ACKNOWLEDGED' && new Date(alert.created_at).getTime() < alertCutoff
        ))
        const alertsPurged = beforeAlertCount - state.alerts.length

        const applicationIds = new Set(state.applications.map(app => app._id?.toString()))
        let orphanedTagged = 0
        state.log_entries = state.log_entries.map(log => {
          if (!log.application_id || applicationIds.has(log.application_id.toString())) return log
          const tags = Array.isArray(log.tags) ? log.tags : []
          const alreadyTagged = log.metadata?.orphaned === true && tags.includes('orphaned')
          if (alreadyTagged) return log
          orphanedTagged += 1
          return {
            ...log,
            tags: tags.includes('orphaned') ? tags : [...tags, 'orphaned'],
            metadata: { ...(log.metadata || {}), orphaned: true },
          }
        })

        const affected = debugLogsRemoved + alertsPurged + orphanedTagged
        const summary = [
          `DEBUG logs (>${logDays}d): ${debugLogsRemoved} removed`,
          `Old alerts (>${alertDays}d): ${alertsPurged} purged`,
          `Orphaned log refs: ${orphanedTagged} tagged`,
        ].join('\n')
        return {
          success: true,
          message: `Browser-local data retention cleanup complete:\n${summary}`,
          affected,
          data: { debugLogsRemoved, alertsPurged, orphanedTagged },
        }
      })
    }
    return { success: false, message: `Unknown trigger type: ${type}` }
  },
  mongoExec: async command => {
    const state = read()
    const match = command.trim().match(/^db\.(log_entries|applications|servers|alerts)\.(find|findOne|count)\(\)$/)
    if (!match) return { error: 'Unsupported command. Use db.<collection>.find(), findOne(), or count()' }
    const [, collection, op] = match
    const docs = copy(state[collection] || [])
    if (op === 'count') return { result: docs.length }
    if (op === 'findOne') return { result: docs.slice(0, 1) }
    return { result: docs.slice(0, 25) }
  },
}

export function demoTick() {
  const templates = [
    ['INFO', 'HTTP GET /api/metrics → 200 OK in 38ms'],
    ['DEBUG', 'WebSocket frame received: op=1 length=512b'],
    ['WARN', 'Connection pool queue depth rose to 18 requests'],
    ['INFO', 'Metrics snapshot exported — 128 metrics flushed to Prometheus'],
    ['ERROR', 'HTTP POST /api/payments → 500 Internal Server Error (1180ms)'],
  ]
  const state = read()
  const pick = templates[Math.floor(Math.random() * templates.length)]
  const app = state.applications[Math.floor(Math.random() * state.applications.length)]
  const server = state.servers[Math.floor(Math.random() * state.servers.length)]
  addDemoLog({ level: pick[0], message: pick[1], applicationId: app?._id, serverId: server?._id, sourceIp: '10.0.1.5' })
  return demoSnapshot()
}
