import React from 'react';

export default class AppErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { error: null };
  }
  static getDerivedStateFromError(error) {
    return { error };
  }
  componentDidCatch(error, info) {
    console.error('Cafe application render error:', error, info?.componentStack);
  }
  render() {
    if (this.state.error) {
      return (
        <main style={{ minHeight: '100vh', display: 'grid', placeItems: 'center', padding: 24, background: '#f7f5f0', color: '#29251f', fontFamily: 'system-ui, sans-serif' }}>
          <section style={{ width: 'min(680px, 100%)', background: '#fff', border: '1px solid #e6dfd4', borderRadius: 16, padding: 28, boxShadow: '0 12px 36px #30201012' }}>
            <div style={{ fontSize: 12, letterSpacing: 2, color: '#98713c', fontWeight: 700 }}>THE COMMON GROUNDS · RECOVERY</div>
            <h1 style={{ margin: '12px 0 8px', fontSize: 26 }}>A screen failed to load</h1>
            <p style={{ color: '#665f55', lineHeight: 1.6 }}>The app caught an error instead of showing a blank page. Reload the app. If it happens again, share the error details below with support.</p>
            <pre style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', padding: 14, background: '#f5f2ed', borderRadius: 8, fontSize: 12 }}>{this.state.error?.message || String(this.state.error)}</pre>
            <button onClick={() => window.location.reload()} style={{ border: 0, borderRadius: 8, padding: '11px 18px', background: '#6f4e2d', color: '#fff', fontWeight: 700, cursor: 'pointer' }}>Reload application</button>
          </section>
        </main>
      );
    }
    return this.props.children;
  }
}
