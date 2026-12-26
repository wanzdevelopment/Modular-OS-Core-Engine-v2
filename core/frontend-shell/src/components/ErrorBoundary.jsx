import React from 'react';
import { RefreshCw } from 'lucide-react';

/**
 * ErrorBoundary: Isolates faulty micro-frontends without crashing the host shell.
 */
export class ErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false, error: null };
  }

  static getDerivedStateFromError(error) {
    return { hasError: true, error };
  }

  componentDidCatch(error, errorInfo) {
    console.error(`[ModularOS Fault Isolation] Module [${this.props.moduleName || 'Unknown'}]:`, error, errorInfo);
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('MODULAR_OS_MODULE_CRASHED', {
        detail: {
          moduleId: this.props.moduleId,
          moduleName: this.props.moduleName,
          error: error.message,
          timestamp: new Date().toISOString(),
        },
      }));
    }
  }

  handleRetry = () => {
    this.setState({ hasError: false, error: null });
    window.location.reload();
  };

  render() {
    if (this.state.hasError) {
      return (
        <div style={{ padding: '24px 0', maxWidth: '640px', margin: '0 auto' }}>
          <div className="mos-callout is-err" style={{ flexDirection: 'column', gap: '12px' }}>
            <div>
              <strong style={{ display: 'block', marginBottom: '4px', fontSize: '14px' }}>
                Module Isolated — Fault Boundary Triggered
              </strong>
              <p style={{ margin: 0, color: 'var(--text-1)', fontSize: '13px' }}>
                Module <code>{this.props.moduleId || this.props.moduleName}</code> threw an unhandled runtime error and was isolated from the core shell.
              </p>
            </div>

            {this.state.error && (
              <pre className="mos-code" style={{ width: '100%', color: '#f08a87' }}>
                {this.state.error.toString()}
              </pre>
            )}

            <div style={{ display: 'flex', gap: '8px' }}>
              <button type="button" onClick={this.handleRetry} className="mos-btn mos-btn-primary mos-btn-sm">
                <RefreshCw size={12} /> Reload Module
              </button>
              <a href="/admin/hub" className="mos-btn mos-btn-secondary mos-btn-sm">
                Return to Hub
              </a>
            </div>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
