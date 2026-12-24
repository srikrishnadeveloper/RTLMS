// Shape-diff harness: same probes against the live backend and the browser-
// local demo, comparing response FIELD SETS recursively. A key present on one
// side and absent on the other is a real divergence — the demo renders
// something the real product never would, or hides something it would.
//
// This harness has already surfaced two real defects:
//   1. serversByDatacenter permanently null-keyed (backend grouped by a
//      nonexistent field) — fixed 2026-12-25.
//   2. demo application documents missing port/team/description and using
//      array-form tech_stack the real API never emits — fixed same day.
//
// Deliberate exclusion: log `metadata` is schema-less by product design —
// operational entries legitimately carry heterogeneous keys. Comparing
// metadata field sets is noise, so the walk skips those subtrees.
//
// Usage: start the backend harness (PORT=8080 node backend/server.js with the
// seed fixtures loaded), then: node scripts/shape-diff-demo-vs-backend.mjs
// Exit code 1 when any divergence exists, 0 when converged.

const store = new Map()
globalThis.localStorage = {
  getItem: key => store.get(key) ?? null,
  setItem: (key, value) => store.set(key, String(value)),
  removeItem: key => store.delete(key),
}
const { demoApi } = await import('../frontend/src/demo-api.js')

const BASE = process.env.RTLMS_BACKEND || 'http://localhost:8080/api'

function fieldSets(v) {
  const out = new Set()
  function walk(val, path) {
    if (val === null || typeof val !== 'object') return
    if (Array.isArray(val)) {
      for (const el of val.slice(0, 30)) walk(el, path + '[]')
      return
    }
    for (const [k, v2] of Object.entries(val)) {
      const p = path ? `${path}.${k}` : k
      if (p.endsWith('metadata') || p.includes('metadata.')) continue // schema-less by design
      out.add(p)
      walk(v2, p)
    }
  }
  walk(v, '')
  return out
}

async function backendGet(path) {
  const res = await fetch(`${BASE}${path}`)
  if (!res.ok) return { __error: res.status }
  return res.json()
}

const probes = [
  ['dashboard', '/dashboard/overview', () => demoApi.dashboard()],
  ['recentLogs', '/logs/recent?limit=30', () => demoApi.recentLogs(30)],
  ['applications', '/applications', () => demoApi.apps()],
  ['servers', '/servers', () => demoApi.servers()],
]

let divergent = 0
for (const [name, path, demoCall] of probes) {
  try {
    const [backend, demo] = await Promise.all([backendGet(path), Promise.resolve().then(demoCall)])
    if (backend.__error) { console.log(`${name}: backend route ${path} -> ${backend.__error} (harness up?)`); divergent++; continue }
    const bKeys = fieldSets(backend)
    const dKeys = fieldSets(demo)
    const onlyBackend = [...bKeys].filter(k => !dKeys.has(k))
    const onlyDemo = [...dKeys].filter(k => !bKeys.has(k))
    if (!onlyBackend.length && !onlyDemo.length) {
      console.log(`${name}: FIELD SETS IDENTICAL`)
    } else {
      divergent++
      console.log(`${name}: DIVERGENT`)
      if (onlyBackend.length) console.log(`  backend-only: ${onlyBackend.slice(0, 8).join(', ')}`)
      if (onlyDemo.length) console.log(`  demo-only   : ${onlyDemo.slice(0, 8).join(', ')}`)
    }
  } catch (e) {
    divergent++
    console.log(`${name}: ERROR ${e.message.slice(0, 90)}`)
  }
}
process.exit(divergent ? 1 : 0)
