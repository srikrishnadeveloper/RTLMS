import { useState, useCallback } from 'react'
import { LayoutDashboard, Database, ScrollText, Wifi, WifiOff, Zap } from 'lucide-react'
import { useWs } from './useWebSocket'
import { STATIC_DEMO, resetDemo } from './demo-api'
import Dashboard from './tabs/Dashboard'
import CrudOps from './tabs/CrudOps'
import LogManagement from './tabs/LogManagement'
import Triggers from './tabs/Triggers'
import Toast, { useToast } from './Toast'

const TABS = [
  { id: 'dashboard', label: 'Overview', icon: LayoutDashboard },
  { id: 'crud', label: 'Resources', icon: Database },
  { id: 'logs', label: 'Logs', icon: ScrollText },
  { id: 'operations', label: 'Runbooks', icon: Zap },
]

export default function App() {
  const [tab, setTab] = useState('dashboard')
  const ws = useWs()
  const toast = useToast()

  const renderTab = useCallback(() => {
    switch (tab) {
      case 'dashboard': return <Dashboard ws={ws} toast={toast} />
      case 'crud': return <CrudOps toast={toast} />
      case 'logs': return <LogManagement toast={toast} ws={ws} />
      case 'operations': return <Triggers toast={toast} />
      default: return null
    }
  }, [tab, ws, toast])

  return (
    <div className="rtlms-shell min-h-screen">
      {/* WCAG 2.4.1: keyboard operators must not tab through the whole nav per tab switch */}
      <a href="#main-content" className="skip-link">Skip to main content</a>
      <header className="rtlms-topline sticky top-0 z-50">
        <div className="max-w-7xl mx-auto px-4 sm:px-6">
          <div className="rtlms-header-row flex items-center justify-between gap-3 h-16">
            <div className="flex items-center gap-3 shrink-0">
              <div className="rtlms-brand-mark" aria-hidden="true">
                <span />
                <span />
                <span />
              </div>
              <div className="min-w-0">
                <h1 className="rtlms-brand whitespace-nowrap">RT-LMS</h1>
                <div className="rtlms-brand-sub hidden sm:block">incident and log operations</div>
              </div>
            </div>

            <nav className="rtlms-nav" aria-label="Operations sections">
              {TABS.map(t => (
                <button
                  key={t.id}
                  onClick={() => setTab(t.id)}
                  className={`rtlms-nav-button ${tab === t.id ? 'is-active' : ''}`}
                  aria-label={t.label}
                  aria-current={tab === t.id ? 'page' : undefined}
                >
                  <t.icon size={15} />
                  <span className={`${tab === t.id ? 'inline' : 'hidden'} lg:inline`}>{t.label}</span>
                </button>
              ))}
            </nav>

            <div className="flex items-center gap-2">
              {STATIC_DEMO && (
                <button
                  onClick={() => {
                    if (window.confirm('Reset the demo data? Every change you made will be discarded and the original fixtures restored.')) {
                      resetDemo()
                      window.location.reload()
                    }
                  }}
                  className="text-[11px] text-slate-500 hover:text-slate-700 underline underline-offset-2 transition-colors"
                  aria-label="Reset demo data to the original fixtures"
                >
                  reset demo
                </button>
              )}
              <div className={`rtlms-connection ${ws.connected ? 'is-live' : 'is-offline'}`}>
                {ws.connected ? <Wifi size={12} /> : <WifiOff size={12} />}
                <span className="rtlms-connection-full">{ws.connected ? (ws.demo ? 'browser-local demo' : 'live bus') : 'offline'}</span>
                <span className="rtlms-connection-short">{ws.connected ? (ws.demo ? 'demo' : 'live') : 'offline'}</span>
              </div>
            </div>
          </div>
        </div>
      </header>

      <main id="main-content" tabIndex={-1} className="max-w-7xl mx-auto px-4 sm:px-6 py-6">
        {renderTab()}
      </main>

      <Toast {...toast} />
    </div>
  )
}
