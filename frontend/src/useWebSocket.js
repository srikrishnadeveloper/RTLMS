import { useEffect, useRef, useState, useCallback } from 'react'
import { STATIC_DEMO, demoSnapshot, demoTick } from './demo-api'

export function useWs() {
  const wsRef = useRef(null)
  const [logs, setLogs] = useState(() => STATIC_DEMO ? demoSnapshot().logs : [])
  const [dashboard, setDashboard] = useState(() => STATIC_DEMO ? demoSnapshot().dashboard : null)
  const [alerts, setAlerts] = useState(() => STATIC_DEMO ? demoSnapshot().alerts : [])
  const [connected, setConnected] = useState(STATIC_DEMO)

  const mountedRef = useRef(true)

  const connect = useCallback(() => {
    if (!mountedRef.current) return
    const proto = window.location.protocol === 'https:' ? 'wss' : 'ws'
    const ws = new WebSocket(`${proto}://${window.location.host}/ws`)
    wsRef.current = ws

    ws.onopen = () => setConnected(true)
    ws.onclose = () => {
      setConnected(false)
      if (mountedRef.current) setTimeout(connect, 3000)
    }
    ws.onerror = () => ws.close()
    ws.onmessage = (e) => {
      try {
        const { topic, data } = JSON.parse(e.data)
        if (topic === 'logs') setLogs(data)
        if (topic === 'dashboard') setDashboard(data)
        if (topic === 'alerts') setAlerts(data)
      } catch {}
    }
  }, [])

  useEffect(() => {
    mountedRef.current = true
    if (STATIC_DEMO) {
      const publish = () => {
        if (!mountedRef.current) return
        const snapshot = demoTick()
        setLogs(snapshot.logs)
        setDashboard(snapshot.dashboard)
        setAlerts(snapshot.alerts)
      }
      const first = setTimeout(publish, 600)
      const interval = setInterval(publish, 4200)
      return () => {
        mountedRef.current = false
        clearTimeout(first)
        clearInterval(interval)
      }
    }
    connect()
    return () => { mountedRef.current = false; wsRef.current?.close() }
  }, [connect])

  return { logs, dashboard, alerts, connected, demo: STATIC_DEMO }
}
