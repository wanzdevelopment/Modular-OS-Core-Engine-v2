import React, { useEffect, useState } from 'react';
import { Link, Outlet, useLocation } from 'react-router-dom';
import { CoreAuth } from '@modular-os/bridge';
import { Activity, ExternalLink, Globe, Layers, LayoutGrid, Puzzle, Users, X } from 'lucide-react';
import { Header } from '../components/Header';
import { BrandMark } from '../components/BrandMark';
import { useBootstrap } from '../core/BootstrapContext';
import { ExtensionSlot } from '../core/ExtensionSlot';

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
            <div className="mos-nav-group-label">Control Plane</div>
            <div className="mos-nav-list">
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
