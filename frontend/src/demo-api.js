export const STATIC_DEMO = typeof window !== 'undefined' && (
  window.location.hostname.endsWith('.vercel.app')
  // the Appwrite mirror is a static-only host — no /api backend exists there either
  || window.location.hostname.endsWith('.appwrite.network')
  || import.meta.env.VITE_RTLMS_STATIC_DEMO === '1'
)

const KEY = 'rtlms.browser-local-demo.v5'
const nowIso = () => new Date().toISOString()
const hex = () => Math.random().toString(16).slice(2, 10)
const copy = value => JSON.parse(JSON.stringify(value))

// Field set mirrors real backend documents: `region` is the datacenter
// concept (the backend's dashboard aggregation groups by it). The first
// demo seed invented `datacenter` — a field real server documents never
// carry — which also masked the backend's own broken aggregation.
const serverSeed = [
  { _id: 'srv-prod-01', hostname: 'prod-server-01', environment: 'production', status: 'active', region: 'ap-south-1a', instance_type: 'c5.2xlarge', role: 'application', app_ids: ['app-api-gateway', 'app-user-auth', 'app-catalog', 'app-recommend'], created_at: '2026-11-02T09:00:00Z', updated_at: '2026-12-20T09:00:00Z' },
  { _id: 'srv-prod-02', hostname: 'prod-server-02', environment: 'production', status: 'active', region: 'ap-south-1a', instance_type: 'c5.2xlarge', role: 'application', app_ids: ['app-api-gateway', 'app-payments', 'app-notify'], created_at: '2026-11-02T09:05:00Z', updated_at: '2026-12-20T09:05:00Z' },
  { _id: 'srv-db-01', hostname: 'prod-db-01', environment: 'production', status: 'active', region: 'ap-south-1b', instance_type: 'r5.xlarge', role: 'database', app_ids: ['app-user-auth', 'app-payments', 'app-recommend'], created_at: '2026-11-03T11:00:00Z', updated_at: '2026-12-19T11:00:00Z' },
  { _id: 'srv-edge-01', hostname: 'edge-cache-01', environment: 'production', status: 'active', region: 'edge-pop', instance_type: 't3.large', role: 'edge', app_ids: ['app-catalog'], created_at: '2026-11-05T14:00:00Z', updated_at: '2026-12-18T14:00:00Z' },
  { _id: 'srv-stage-01', hostname: 'staging-node-01', environment: 'staging', status: 'maintenance', region: 'ap-south-1c', instance_type: 't3.medium', role: 'application', app_ids: ['app-notify'], created_at: '2026-11-06T08:00:00Z', updated_at: '2026-12-17T08:00:00Z' },
]

const appSeed = [
  // Field-for-field the real backend document shape: string tech_stack (not
  // the array the first demo invented — the UI's Array.isArray tolerance was
  // papering over the divergence), plus port/team/description/timestamps.
  { _id: 'app-api-gateway', app_name: 'APIGateway', environment: 'production', tech_stack: 'Node.js/Express', port: 8080, team: 'platform', description: 'Edge routing, rate limiting and request authentication for all services.', server_ids: ['srv-prod-01', 'srv-prod-02'], created_at: '2026-11-02T09:00:00Z', updated_at: '2026-12-20T09:00:00Z' },
  { _id: 'app-user-auth', app_name: 'UserAuth', environment: 'production', tech_stack: 'Go/Gin', port: 8083, team: 'identity', description: 'Authentication, session management and SSO integration.', server_ids: ['srv-prod-01', 'srv-db-01'], created_at: '2026-11-02T10:00:00Z', updated_at: '2026-12-19T10:00:00Z' },
  { _id: 'app-payments', app_name: 'PaymentService', environment: 'production', tech_stack: 'Java/Spring Boot', port: 8082, team: 'payments', description: 'Handles card, wallet and BNPL transactions with PCI-DSS compliance.', server_ids: ['srv-prod-02', 'srv-db-01'], created_at: '2026-11-03T11:00:00Z', updated_at: '2026-12-20T11:00:00Z' },
  { _id: 'app-catalog', app_name: 'ProductCatalog', environment: 'production', tech_stack: 'Python/FastAPI', port: 8085, team: 'commerce', description: 'Product search, indexing and category management.', server_ids: ['srv-prod-01', 'srv-edge-01'], created_at: '2026-11-04T12:00:00Z', updated_at: '2026-12-18T12:00:00Z' },
  { _id: 'app-notify', app_name: 'NotificationEngine', environment: 'staging', tech_stack: 'Node.js/NestJS', port: 8086, team: 'platform', description: 'Email, SMS and push notification orchestration.', server_ids: ['srv-prod-02', 'srv-stage-01'], created_at: '2026-11-05T13:00:00Z', updated_at: '2026-12-17T13:00:00Z' },
  { _id: 'app-recommend', app_name: 'RecommendationEngine', environment: 'production', tech_stack: 'Python/FastAPI', port: 8088, team: 'data', description: 'ML-driven product recommendations and personalization.', server_ids: ['srv-prod-01', 'srv-db-01'], created_at: '2026-11-06T14:00:00Z', updated_at: '2026-12-16T14:00:00Z' },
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

// Per-entry numeric variation: seed templates cycle (42 INFO entries over 6
// templates = each repeated ~7×), and byte-identical durations/ids/percentages
// across repetitions are the fabrication tell in an operations feed. Each
// emission varies identifiers and magnitudes within plausible ranges while
// preserving semantic constants (status codes, template structure). Keyed on
// the entry index so a given seed is stable within one page load.
function varyNumericTokens(message, i) {
  const spin = (n, mod) => (n * 31 + i * 17 + 7) % mod
  return message
    .replace(/user_(\d{4})/g, (_m, n) => `user_${1000 + spin(Number(n), 9000)}`)
    .replace(/\b(\d+)ms\b/g, (_m, n) => {
      const base = Number(n)
      const delta = (spin(base, Math.max(1, Math.floor(base / 2))) - Math.floor(base / 4))
      return `${Math.max(1, base + delta)}ms`
    })
    .replace(/\b(\d{1,2})%/g, (_m, n) => `${Math.max(1, Number(n) - 3 + spin(Number(n), 7))}%`)
    .replace(/\b(\d+\.\d+\.\d+\.)(\d+)\b/g, (_m, head, tail) => `${head}${1 + spin(Number(tail), 250)}`)
    .replace(/TTL (\d+)s/g, (_m, n) => `TTL ${Number(n) - 300 + spin(Number(n), 600)}s`)
    .replace(/length=(\d+)b/g, (_m, n) => `length=${Number(n) - 128 + spin(Number(n), 512)}b`)
    .replace(/(\d+) metrics flushed/g, (_m, n) => `${Number(n) - 64 + spin(Number(n), 128)} metrics flushed`)
    .replace(/(\d+) records checked/g, (_m, n) => `${Number(n) - 20 + spin(Number(n), 40)} records checked`)
    .replace(/Retry #(\d)/g, (_m, n) => `Retry #${1 + spin(Number(n), 3)}`)
}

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
      message: varyNumericTokens(message, i),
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
      // Per-entry duration spread: twelve byte-identical millisecond values
      // are the same fabrication tell the live tick jitter fixes — a real
      // payment storm recurs with varying latency.
      message: `HTTP POST /api/payments → 500 Internal Server Error (${1130 + ((i * 53) % 210)}ms)`,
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
const VALID_LOG_LEVELS = ['DEBUG', 'INFO', 'WARN', 'ERROR', 'CRITICAL']

function boundedHours(value, fallback) {
  const parsed = parseInt(value)
  return Number.isFinite(parsed) && parsed > 0 ? Math.min(parsed, 720) : fallback
}

function validateLogInput(body) {
  // Strict-typing parity with the backend: non-string input must earn the
  // honest validation error, not a raw TypeError from .trim()/.toUpperCase()
  // crashing on a number or object.
  if (typeof body.message !== 'string' || !body.message.trim()) throw new Error('Message is required and must be a string')
  if (body.level !== undefined && typeof body.level !== 'string') throw new Error('level must be a string')
  const level = (body.level || 'INFO').toUpperCase()
  if (!VALID_LOG_LEVELS.includes(level)) {
    throw new Error(`Invalid level; must be one of ${VALID_LOG_LEVELS.join(', ')}`)
  }
  if (body.message.length > 4000) throw new Error('Message too long (max 4000 chars)')
  return { ...body, level }
}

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
    const key = server.region || 'unknown'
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

function unsafeUpdateKey(key) {
  return key.startsWith('$') || key.includes('.') || key === '__proto__' || key === 'constructor' || key === 'prototype'
}

function validatedUpdateBody(body) {
  const update = {}
  for (const [key, value] of Object.entries(body || {})) {
    if (key === '_id') continue
    if (unsafeUpdateKey(key)) throw new Error(`Field name not allowed: ${key}`)
    if (value != null) update[key] = value
  }
  return update
}

function removeAlertReferences(state, appId) {
  state.alerts = state.alerts.filter(alert => !idEq(alert.application_id, appId))
}

// Inverse-link maintenance — exact port of the backend's resyncInverseLinks:
// server_ids on applications and app_ids on servers are two views of one
// relationship. Any write to either side re-derives the other, or API
// consumers see broken reverse linkage. The first demo implementation never
// maintained the inverse at all.
function resyncInverseLinks(state, inverseColl, inverseField, docId, forwardIds) {
  const ids = (forwardIds || []).map(x => x?.toString?.() ?? x)
  for (const doc of state[inverseColl]) {
    const docIdStr = doc._id?.toString?.() ?? doc._id
    const has = (doc[inverseField] || []).map(x => x?.toString?.() ?? x)
    const shouldLink = ids.includes(docIdStr)
    const isLinked = has.includes(docId?.toString?.() ?? docId)
    if (shouldLink && !isLinked) {
      doc[inverseField] = [...has, docId]
    } else if (!shouldLink && isLinked) {
      doc[inverseField] = has.filter(x => x !== (docId?.toString?.() ?? docId))
    }
  }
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
    const log = addDemoLog(validateLogInput(body))
    return { success: true, log }
  },
  apps: async () => copy(read().applications),


  createApp: async body => mutate(state => {
    // Strict typing, not coercion: String({}) is the literal garbage string
    // "[object Object]" — the backend refuses it, the demo must too.
    if (body.app_name !== undefined && typeof body.app_name !== 'string') throw new Error('app_name must be a string')
    const appName = (body.app_name || '').trim()
    if (!appName) throw new Error('app_name is required')
    const doc = { ...body, app_name: appName, _id: `app-${hex()}`, created_at: nowIso() }
    state.applications.push(doc)
    resyncInverseLinks(state, 'servers', 'app_ids', doc._id, doc.server_ids)
    return copy(doc)
  }),
  updateApp: async (id, body) => mutate(state => {
    const index = state.applications.findIndex(item => idEq(item._id, id))
    if (index < 0) throw new Error('Not found')
    state.applications[index] = { ...state.applications[index], ...validatedUpdateBody(body), _id: state.applications[index]._id }
    resyncInverseLinks(state, 'servers', 'app_ids', state.applications[index]._id, state.applications[index].server_ids)
    return copy(state.applications[index])
  }),
  deleteApp: async id => mutate(state => {
    const index = state.applications.findIndex(item => idEq(item._id, id))
    if (index < 0) throw new Error('Not found')
    const retainedLogs = state.log_entries.filter(log => idEq(log.application_id, id)).length
    state.applications = state.applications.filter(item => !idEq(item._id, id))
    removeAlertReferences(state, id)
    // Inverse cleanup — backend parity ($pull app_ids): a deleted app must
    // not linger in server back-references, exactly as deleteServer already
    // cleans server_ids. The asymmetry left dangling inverse links.
    state.servers = state.servers.map(srv => ({ ...srv, app_ids: (srv.app_ids || []).filter(appId => !idEq(appId, id)) }))
    return { success: true, retainedLogs }
  }),
  servers: async () => copy(read().servers),
  createServer: async body => mutate(state => {
    if (body.hostname !== undefined && typeof body.hostname !== 'string') throw new Error('hostname must be a string')
    const hostname = (body.hostname || '').trim()
    if (!hostname) throw new Error('hostname is required')
    const doc = { ...body, hostname, _id: `srv-${hex()}`, region: body.region || body.datacenter || 'browser-local' }
    delete doc.datacenter
    state.servers.push(doc)
    resyncInverseLinks(state, 'applications', 'server_ids', doc._id, doc.app_ids)
    return copy(doc)
  }),
  updateServer: async (id, body) => mutate(state => {
    const index = state.servers.findIndex(item => idEq(item._id, id))
    if (index < 0) throw new Error('Not found')
    state.servers[index] = { ...state.servers[index], ...validatedUpdateBody(body), _id: state.servers[index]._id }
    resyncInverseLinks(state, 'applications', 'server_ids', state.servers[index]._id, state.servers[index].app_ids)
    return copy(state.servers[index])
  }),
  deleteServer: async id => mutate(state => {
    // Parity with deleteApp and the backend: deleting nothing must not report
    // success, and log retention is reported rather than implied away.
    if (!state.servers.some(item => idEq(item._id, id))) throw new Error('Not found')
    const retainedLogs = state.log_entries.filter(log => idEq(log.server_id, id)).length
    state.servers = state.servers.filter(item => !idEq(item._id, id))
    state.applications = state.applications.map(app => ({ ...app, server_ids: (app.server_ids || []).filter(serverId => !idEq(serverId, id)) }))
    return { success: true, retainedLogs }
  }),
  alerts: async () => copy(activeAlerts(read().alerts)),
  acknowledgeAlert: async id => mutate(state => {
    // Parity with the backend fix: matching nothing must not report success —
    // a silent no-op tells the operator an alert was handled when nothing
    // happened. The throw surfaces exactly like the backend's 404 detail.
    if (!state.alerts.some(alert => idEq(alert._id, id))) throw new Error('alert not found')
    state.alerts = state.alerts.map(alert => idEq(alert._id, id) ? { ...alert, status: 'ACKNOWLEDGED', acknowledged_at: nowIso() } : alert)
    return { success: true }
  }),
  dismissAlert: async id => mutate(state => {
    if (!state.alerts.some(alert => idEq(alert._id, id))) throw new Error('alert not found')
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
      // Clamp-note parity with the backend: silently reshaping the requested
      // window means the operator asked for one thing and reads another —
      // annotate whenever the effective window differs from the request.
      const rawHours = parseInt(body.params?.hours)
      const hours = boundedHours(body.params?.hours, 48)
      const clampNote = (Number.isFinite(rawHours) && rawHours > 720)
        ? ` (requested ${rawHours}h — clamped to the 720h maximum)`
        : (!Number.isFinite(rawHours) || rawHours <= 0) && body.params?.hours !== undefined
          ? ` (invalid hours value — using the 48h default)` : ''
      const since = Date.now() - hours * 3_600_000
      const groups = new Map()
      for (const log of state.log_entries) {
        const time = new Date(log.timestamp).getTime()
        if (log.level !== 'ERROR' || time < since) continue
        const applicationId = log.application_id?.toString?.() || ''
        const serverId = log.server_id?.toString?.() || ''
        const key = `${applicationId}|${serverId}`
        const group = groups.get(key) || { applicationId, serverId, count: 0, latest: 0, sampleMessage: log.message }
        group.count += 1
        if (time >= group.latest) {
          group.latest = time
          group.sampleMessage = log.message
        }
        groups.set(key, group)
      }
      // Count every in-window error BEFORE capping the display — the headline
      // used to sum only the five displayed hotspots, so an operator reading
      // "Found 5 errors" could be looking at 7+ real ones. Understatement is
      // the dangerous direction in an incident tool.
      const allGroups = [...groups.values()].sort((a, b) => b.count - a.count || b.latest - a.latest)
      const totalErrors = allGroups.reduce((sum, group) => sum + group.count, 0)
      const totalHotspots = allGroups.length
      // Same honest-attribution contract as the backend pipeline: a null
      // reference means the log never carried context; a non-null reference
      // that resolves to nothing means the entity was deleted underneath the
      // log. One ambiguous 'Unknown' for both hides referential damage.
      const hotspots = allGroups
        .slice(0, 5)
        .map(group => ({
          application: !group.applicationId
            ? 'no app context'
            : state.applications.find(app => idEq(app._id, group.applicationId))?.app_name || '(deleted application)',
          server: !group.serverId
            ? 'no server context'
            : state.servers.find(server => idEq(server._id, group.serverId))?.hostname || '(deleted server)',
          errorCount: group.count,
          latestError: new Date(group.latest).toISOString(),
          sampleMessage: group.sampleMessage,
        }))
      const details = hotspots.map((hotspot, index) => `#${index + 1} ${hotspot.application} @ ${hotspot.server} → ${hotspot.errorCount} error${hotspot.errorCount === 1 ? '' : 's'}`).join('\n')
      return {
        success: true,
        message: hotspots.length
          ? `Found ${totalErrors} error${totalErrors === 1 ? '' : 's'} across ${totalHotspots} hotspot${totalHotspots === 1 ? '' : 's'} in last ${hours}h${totalHotspots > 5 ? ` — top 5 of ${totalHotspots} shown` : ''}${clampNote}:\n${details}`
          : `No errors found in the last ${hours}h`,
        affected: totalErrors,
        data: hotspots,
      }
    }
    if (type === 'cascade_status_sync') {
      return mutate(state => {
        const downServers = state.servers.filter(server => ['inactive', 'maintenance'].includes(server.status))
        if (downServers.length === 0) {
          return { success: true, message: 'All servers are active — nothing to sync', affected: 0 }
        }

        let alertsCreated = 0
        for (const server of downServers) {
          const text = `Server ${server.hostname} (${server.ip_address || 'browser-local'}) is ${server.status} — auto-generated by cascade sync`
          const exists = state.alerts.some(alert => alert.status === 'ACTIVE' && [alert.message, alert.description, alert.alert_name].some(value => value?.includes(server.hostname)))
          if (exists) continue
          alertsCreated += 1
          state.alerts.push({
            _id: `alert-${hex()}`,
            alert_id: `ALT-${hex().toUpperCase()}`,
            alert_name: 'Server Status Sync',
            description: text,
            message: text,
            severity: server.status === 'inactive' ? 'HIGH' : 'MEDIUM',
            status: 'ACTIVE',
            source: 'cascade_status_sync',
            rule_name: 'inactive or maintenance server detected',
            condition: text,
            trigger_count: 1,
            server_id: server._id,
            created_at: nowIso(),
            last_triggered: nowIso(),
            notification_channels: [],
          })
        }

        const downServerIds = new Set(downServers.map(server => server._id?.toString()))
        let logsTagged = 0
        state.log_entries = state.log_entries.map(log => {
          if (!log.server_id || !downServerIds.has(log.server_id.toString()) || log.metadata?.server_down === true) return log
          logsTagged += 1
          const tags = Array.isArray(log.tags) ? log.tags : []
          return {
            ...log,
            tags: tags.includes('server-down') ? tags : [...tags, 'server-down'],
            metadata: { ...(log.metadata || {}), server_down: true },
          }
        })

        return {
          success: true,
          message: `Synced ${downServers.length} down servers → ${alertsCreated} new alerts created, ${logsTagged} log entries tagged`,
          affected: alertsCreated + logsTagged,
          data: { downServers: downServers.map(server => server.hostname), alertsCreated, logsTagged },
        }
      })
    }
    if (type === 'service_health_report') {
      const hours = boundedHours(body.params?.hours, 24)
      const since = Date.now() - hours * 3_600_000
      const windowLogs = state.log_entries.filter(log => new Date(log.timestamp).getTime() >= since)

      const levelCounts = new Map()
      const hourCounts = new Map()
      const sourceCounts = new Map()
      let errors = 0
      let warns = 0
      for (const log of windowLogs) {
        levelCounts.set(log.level, (levelCounts.get(log.level) || 0) + 1)
        const hour = new Date(log.timestamp).getUTCHours()
        const hourRow = hourCounts.get(hour) || { _id: hour, count: 0, errors: 0 }
        hourRow.count += 1
        if (log.level === 'ERROR') hourRow.errors += 1
        hourCounts.set(hour, hourRow)
        if (log.source_ip) sourceCounts.set(log.source_ip, (sourceCounts.get(log.source_ip) || 0) + 1)
        if (log.level === 'ERROR') errors += 1
        if (log.level === 'WARN') warns += 1
      }

      const byLevel = [...levelCounts.entries()].map(([_id, count]) => ({ _id, count })).sort((a, b) => b.count - a.count)
      const byHour = [...hourCounts.values()].sort((a, b) => a._id - b._id)
      const topSources = [...sourceCounts.entries()].map(([_id, count]) => ({ _id, count })).sort((a, b) => b.count - a.count).slice(0, 5)
      const stats = { _id: null, total: windowLogs.length, errors, warns }
      const report = { byLevel, byHour, topSources, errorRate: [stats] }
      const errPct = stats.total ? ((stats.errors / stats.total) * 100).toFixed(1) : 0
      const warnPct = stats.total ? ((stats.warns / stats.total) * 100).toFixed(1) : 0
      const levels = byLevel.map(row => `${row._id}: ${row.count}`).join(', ')
      const peakHour = byHour.reduce((max, row) => row.count > (max?.count || 0) ? row : max, null)
      const distinctSources = sourceCounts.size
      const topIPs = topSources.map(row => `${row._id} (${row.count})`).join(', ')
      return {
        success: true,
        message: `${hours}h Report — ${stats.total} log${stats.total === 1 ? '' : 's'} | Error rate: ${errPct}% | Warn rate: ${warnPct}%\n` +
                 `Breakdown: ${levels}\n` +
                 `Peak hour: ${peakHour ? `${peakHour._id}:00 UTC (${peakHour.count} log${peakHour.count === 1 ? '' : 's'}, ${peakHour.errors} error${peakHour.errors === 1 ? '' : 's'})` : 'N/A'}\n` +
                 `Top IPs: ${topIPs || 'N/A'}${distinctSources > 5 ? ` — 5 of ${distinctSources} distinct sources shown` : ''}`,
        affected: stats.total,
        data: report,
      }
    }
    if (type === 'data_retention_cleanup') {
      const parseRetentionDays = (value, fallback, name) => {
        if (value === undefined || value === null || value === '') return { value: fallback }
        const n = Number(value)
        if (!Number.isFinite(n) || n < 1 || n > 3650) {
          return { error: `${name} must be a number between 1 and 3650 days` }
        }
        return { value: n }
      }
      const logDaysResult = parseRetentionDays(body.params?.logDays, 30, 'logDays')
      if (logDaysResult.error) return { success: false, message: logDaysResult.error }
      const alertDaysResult = parseRetentionDays(body.params?.alertDays, 7, 'alertDays')
      if (alertDaysResult.error) return { success: false, message: alertDaysResult.error }
      return mutate(state => {
        const logDays = logDaysResult.value
        const alertDays = alertDaysResult.value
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
    // Same disclosure contract as the backend: a capped result set must say
    // so, or 25 rows of a larger collection read as the whole truth.
    const shown = docs.slice(0, 20) // same cap as the backend and as the console copy discloses
    return {
      result: shown,
      ...(docs.length > shown.length ? { truncated: true, showing: shown.length, total: docs.length } : {}),
    }
  },
}

// Numeric jitter: identical durations/depths across repetitions are the
// fabrication tell in a live feed — real systems never produce (1180ms)
// three times in a row. Templates carry {ms}/{bytes}/{depth}/{metrics}
// placeholders jittered per emission inside plausible operational ranges.
const jitter = (message) => message
  .replace(/\{ms\}/g, () => String(900 + Math.floor(Math.random() * 700)))
  .replace(/\{fastms\}/g, () => String(24 + Math.floor(Math.random() * 40)))
  .replace(/\{bytes\}/g, () => String(256 + Math.floor(Math.random() * 768)))
  .replace(/\{depth\}/g, () => String(9 + Math.floor(Math.random() * 18)))
  .replace(/\{metrics\}/g, () => String(96 + Math.floor(Math.random() * 80)))

// Self-healing demo: visitors can mutate or delete every fixture through the
// CRUD surface, and the state persists in localStorage — without a reset path
// a curious first-time visitor's broken demo follows them across visits.
export function resetDemo() {
  try { localStorage.removeItem(KEY) } catch {}
}

export function demoTick() {
  const templates = [
    ['INFO', 'HTTP GET /api/metrics → 200 OK in {fastms}ms'],
    ['DEBUG', 'WebSocket frame received: op=1 length={bytes}b'],
    ['WARN', 'Connection pool queue depth rose to {depth} requests'],
    ['INFO', 'Metrics snapshot exported — {metrics} metrics flushed to Prometheus'],
    ['ERROR', 'HTTP POST /api/payments → 500 Internal Server Error ({ms}ms)'],
  ]
  const state = read()
  const pick = templates[Math.floor(Math.random() * templates.length)]
  const app = state.applications[Math.floor(Math.random() * state.applications.length)]
  const server = state.servers[Math.floor(Math.random() * state.servers.length)]
  addDemoLog({ level: pick[0], message: jitter(pick[1]), applicationId: app?._id, serverId: server?._id, sourceIp: '10.0.1.5' })
  return demoSnapshot()
}
