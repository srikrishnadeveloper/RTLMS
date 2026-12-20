import React from 'react';

// A render error anywhere in the dashboard used to white-screen the whole
// operations surface. This boundary keeps the failure contained, owns it
// honestly, and offers recovery. Internals are never rendered to the user.
export default class ErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { failed: false };
  }

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch(error, info) {
    console.error('render error caught by boundary:', error, info);
  }

  render() {
    if (this.state.failed) {
      return (
        <main style={{ minHeight: '100vh', display: 'grid', placeItems: 'center', padding: '2rem', background: '#0f172a', color: '#e2e8f0', fontFamily: 'system-ui, sans-serif' }}>
          <section style={{ maxWidth: '32rem', textAlign: 'center', background: '#1e293b', border: '1px solid #334155', borderRadius: '1rem', padding: '2rem' }}>
            <h1 style={{ fontSize: '1.4rem', fontWeight: 600 }}>This section could not load</h1>
            <p style={{ marginTop: '0.75rem', fontSize: '0.9rem', lineHeight: 1.6, color: '#94a3b8' }}>
              An unexpected problem occurred while rendering the dashboard. Try reloading — the realtime demo state rebuilds itself.
            </p>
            <button
              onClick={() => window.location.reload()}
              style={{ marginTop: '1.25rem', minHeight: '2.75rem', padding: '0 1.25rem', borderRadius: '0.75rem', border: 'none', background: '#3b82f6', color: '#fff', fontWeight: 600, cursor: 'pointer' }}
            >
              Reload dashboard
            </button>
          </section>
        </main>
      );
    }
    return this.props.children;
  }
}
