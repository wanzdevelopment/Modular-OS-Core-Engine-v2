import React, { useEffect, useState } from 'react';
import { Link, Outlet, useLocation } from 'react-router-dom';
import { CoreAuth } from '@modular-os/bridge';
import { Activity, ArrowLeft, ExternalLink, Globe, Layers, LayoutGrid, Loader2, Lock, LogOut, Puzzle, Users, X } from 'lucide-react';
import { api } from '../api/apiClient';
import { Header } from '../components/Header';
import { BrandMark } from '../components/BrandMark';
import { useBootstrap } from '../core/BootstrapContext';
import { ExtensionSlot } from '../core/ExtensionSlot';

function AdminAccessGate({ currentUser }) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState('');

  const handleSubmit = async (e) => {
    e.preventDefault();
    setIsSubmitting(true);
    setErrorMessage('');
    try {
      const data = await api.post('/extensions/cams/login', { email, password });
      if (!data?.success) throw new Error(data?.message || 'Authentication failed.');
      CoreAuth.setUser(data.user);
      setPassword('');
    } catch (err) {
      setErrorMessage(err.message || 'Authentication failed.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleSignOut = async () => {
    try {
      await api.post('/extensions/cams/logout');
    } catch {
      // Ignore already-expired errors during logout
    } finally {
      CoreAuth.clearSession();
    }
  };

  return (
    <div style={{ minHeight: '100vh', display: 'grid', placeItems: 'center', padding: '24px', background: 'var(--bg-0)' }}>
      <div className="mos-panel" style={{ width: '100%', maxWidth: '380px', padding: '24px' }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '18px' }}>
          <BrandMark to="/" />
          <span className="mos-status is-muted">
            <Lock size={11} />
            restricted
          </span>
        </div>

        {currentUser ? (
          <div>
            <h1 style={{ margin: '0 0 6px', fontSize: '16px', fontWeight: 600, color: 'var(--text-0)' }}>
              403 — Access Denied
            </h1>
            <p style={{ margin: '0 0 18px', fontSize: '12.5px', color: 'var(--text-1)', lineHeight: 1.55 }}>
              Signed in as <code>{currentUser.email}</code> ({currentUser.globalRole}). Operator (<code>admin</code>) or <code>super_admin</code> privilege is required to access this area.
            </p>
            <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
              <Link to="/" className="mos-btn mos-btn-secondary mos-btn-sm">
                <ArrowLeft size={13} /> Back to Site
              </Link>
              <button type="button" onClick={handleSignOut} className="mos-btn mos-btn-danger mos-btn-sm">
                <LogOut size={13} /> Sign Out
              </button>
            </div>
          </div>
        ) : (
          <form onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
            <div>
              <h1 style={{ margin: '0 0 4px', fontSize: '16px', fontWeight: 600, color: 'var(--text-0)' }}>
                Administrator Sign In
              </h1>
              <p style={{ margin: 0, fontSize: '12px', color: 'var(--text-2)' }}>
                Authenticate with CAMS to continue.
              </p>
            </div>

            {errorMessage && (
              <div className="mos-callout is-err" style={{ marginBottom: 0, padding: '8px 12px', fontSize: '12.5px' }}>
                {errorMessage}
              </div>
            )}

            <div>
              <label className="mos-label" htmlFor="admin-gate-email">Email</label>
              <input
                id="admin-gate-email"
                type="email"
                required
                autoComplete="username"
                placeholder="name@domain"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="mos-input"
              />
            </div>

            <div>
              <label className="mos-label" htmlFor="admin-gate-password">Password</label>
              <input
                id="admin-gate-password"
                type="password"
                required
                autoComplete="current-password"
                placeholder="Password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="mos-input"
              />
            </div>

            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginTop: '4px' }}>
              <Link to="/" className="mos-btn mos-btn-ghost mos-btn-sm">
                <ArrowLeft size={13} /> Back to Site
              </Link>
              <button type="submit" disabled={isSubmitting} className="mos-btn mos-btn-primary mos-btn-sm">
                {isSubmitting ? <Loader2 size={13} className="animate-spin" /> : 'Sign In'}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}

export function AdminLayout({ children }) {
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [currentUser, setCurrentUser] = useState(CoreAuth.getUser());
  const { modules } = useBootstrap();
  const location = useLocation();

  useEffect(() => {
    const onAuth = () => setCurrentUser(CoreAuth.getUser());
    window.addEventListener('MODULAR_OS_AUTH_CHANGED', onAuth);
    return () => window.removeEventListener('MODULAR_OS_AUTH_CHANGED', onAuth);
  }, []);

  useEffect(() => {
    setSidebarOpen(false);
  }, [location.pathname, location.search]);

  useEffect(() => {
    if (!sidebarOpen) return;
    const onKey = (e) => {
      if (e.key === 'Escape') setSidebarOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [sidebarOpen]);

  const role = currentUser?.globalRole;
  const isSuperAdmin = role === 'super_admin';
  const isOperator = isSuperAdmin || role === 'admin';

  if (!isOperator) {
    return <AdminAccessGate currentUser={currentUser} />;
  }

  const tab = new URLSearchParams(location.search).get('tab') || 'modules';
  const isHub = location.pathname === '/admin/hub';
  const isRegistry = location.pathname === '/admin/registry' || location.pathname === '/admin';

  return (
    <div className="mos-app">
      <div
        className={`mos-sidebar-backdrop ${sidebarOpen ? 'is-open' : ''}`}
        onClick={() => setSidebarOpen(false)}
      />

      <aside className={`mos-sidebar ${sidebarOpen ? 'is-open' : ''}`} aria-label="Primary Navigation">
        <div className="mos-sidebar-head">
          <BrandMark to="/admin/hub" />
          <button
            type="button"
            onClick={() => setSidebarOpen(false)}
            className="mos-btn mos-btn-ghost mos-btn-icon mos-sidebar-close"
            aria-label="Close navigation"
          >
            <X size={16} />
          </button>
        </div>

        <nav className="mos-sidebar-nav">
          <div>
            <div className="mos-nav-group-label">Workspace</div>
            <div className="mos-nav-list">
              <Link to="/admin/hub" className={`mos-nav-item ${isHub ? 'is-active' : ''}`}>
                <LayoutGrid size={15} />
                <span>Portal Hub</span>
              </Link>
              <Link to="/" className="mos-nav-item">
                <ExternalLink size={15} />
                <span>Public Entry (/)</span>
              </Link>
            </div>
          </div>

          <div>
            <div className="mos-nav-group-label">{isSuperAdmin ? 'Control Plane' : 'Operations'}</div>
            <div className="mos-nav-list">
              {isSuperAdmin && (
                <>
                  <Link
                    to="/admin/registry?tab=modules"
                    className={`mos-nav-item ${isRegistry && tab === 'modules' ? 'is-active' : ''}`}
                  >
                    <Layers size={15} />
                    <span>Modules</span>
                  </Link>
                  <Link
                    to="/admin/registry?tab=extensions"
                    className={`mos-nav-item ${isRegistry && tab === 'extensions' ? 'is-active' : ''}`}
                  >
                    <Puzzle size={15} />
                    <span>Extensions</span>
                  </Link>
                  <Link
                    to="/admin/registry?tab=users"
                    className={`mos-nav-item ${isRegistry && tab === 'users' ? 'is-active' : ''}`}
                  >
                    <Users size={15} />
                    <span>Users</span>
                  </Link>
                  <Link
                    to="/admin/registry?tab=site"
                    className={`mos-nav-item ${isRegistry && tab === 'site' ? 'is-active' : ''}`}
                  >
                    <Globe size={15} />
                    <span>Site</span>
                  </Link>
                </>
              )}
              <Link
                to="/admin/registry?tab=health"
                className={`mos-nav-item ${isRegistry && tab === 'health' ? 'is-active' : ''}`}
              >
                <Activity size={15} />
                <span>Health &amp; Logs</span>
              </Link>
            </div>
          </div>

          <div>
            <div className="mos-nav-group-label">Mounted Modules ({modules.length})</div>
            <div className="mos-nav-list">
              {modules.length === 0 ? (
                <div style={{ padding: '4px 8px', fontSize: '12px', color: 'var(--text-2)' }}>
                  No active modules
                </div>
              ) : (
                modules.map((m) => {
                  const active = location.pathname === `/m/${m.module_id}`;
                  return (
                    <Link
                      key={m.id}
                      to={`/m/${m.module_id}`}
                      className={`mos-nav-item mos-nav-item-mono ${active ? 'is-active' : ''}`}
                      title={m.name}
                    >
                      <span className="mos-status-dot" style={{ background: m.is_default_home ? 'var(--accent)' : 'var(--ok)' }} />
                      <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>{m.module_id}</span>
                    </Link>
                  );
                })
              )}
            </div>
          </div>
        </nav>

        <div className="mos-sidebar-foot">
          <span>kernel-v2</span>
          <span className={`mos-status ${currentUser ? 'is-ok' : 'is-muted'}`}>
            <span className="mos-status-dot" />
            {currentUser ? 'auth' : 'guest'}
          </span>
        </div>
      </aside>

      <div className="mos-shell-col">
        <Header onToggleSidebar={() => setSidebarOpen((v) => !v)} />
        <main className="mos-main">
          <ExtensionSlot slot="workspace-banner" />
          {children || <Outlet />}
        </main>
        <footer className="mos-footer">
          <span>ModularOS Core Engine v2.0</span>
          <span>Anti-Mesh Event Bus · Zero-Trust HMAC/JWT</span>
        </footer>
      </div>
    </div>
  );
}

export default AdminLayout;
