import React, { useEffect, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { CoreAuth } from '@modular-os/bridge';
import { LogIn, LogOut, Menu } from 'lucide-react';
import { api } from '../api/apiClient';
import { ExtensionSlot } from '../core/ExtensionSlot';

const TAB_LABELS = {
  modules: 'Modules',
  extensions: 'Extensions',
  users: 'Users',
  site: 'Site',
  health: 'Health & Logs',
};

function buildBreadcrumbs(location) {
  const path = location.pathname;
  const tab = new URLSearchParams(location.search).get('tab') || 'modules';

  if (path === '/admin/hub') {
    return [{ label: 'Portal Hub' }];
  }
  if (path.startsWith('/admin/registry') || path === '/admin') {
    return [
      { label: 'Control Plane', to: '/admin/registry?tab=modules' },
      { label: TAB_LABELS[tab] || 'Modules' },
    ];
  }
  if (path.startsWith('/m/')) {
    const id = path.slice(3).split('/')[0];
    return [
      { label: 'Portal Hub', to: '/admin/hub' },
      { label: id, mono: true },
    ];
  }
  return [{ label: 'Workspace' }];
}

export function Header({ onToggleSidebar }) {
  const [currentUser, setCurrentUser] = useState(CoreAuth.getUser());
  const location = useLocation();

  useEffect(() => {
    const handleAuthChange = () => setCurrentUser(CoreAuth.getUser());
    window.addEventListener('MODULAR_OS_AUTH_CHANGED', handleAuthChange);
    return () => window.removeEventListener('MODULAR_OS_AUTH_CHANGED', handleAuthChange);
  }, []);

  const handleLogout = async () => {
    try {
      await api.post('/extensions/cams/logout');
    } catch {
      // Ignore network/already-expired errors during logout
    } finally {
      CoreAuth.clearSession();
    }
  };

  const crumbs = buildBreadcrumbs(location);

  return (
    <header className="mos-topbar">
      <div className="mos-topbar-left">
        <button
          type="button"
          onClick={onToggleSidebar}
          className="mos-btn mos-btn-ghost mos-btn-icon mos-menu-btn"
          aria-label="Open navigation"
        >
          <Menu size={17} />
        </button>

        <nav className="mos-breadcrumbs" aria-label="Breadcrumb">
          <Link to="/admin/hub">ModularOS</Link>
          {crumbs.map((c, idx) => (
            <React.Fragment key={`${c.label}-${idx}`}>
              <span className="mos-crumb-sep">/</span>
              {c.to ? (
                <Link to={c.to}>{c.label}</Link>
              ) : (
                <span className={`mos-crumb-current ${c.mono ? 'mos-mono' : ''}`}>{c.label}</span>
              )}
            </React.Fragment>
          ))}
        </nav>
      </div>

      <div className="mos-topbar-right">
        <span className={`mos-status ${currentUser ? 'is-ok' : 'is-muted'}`} title={currentUser ? 'SSE channel authenticated' : 'Sign in for SSE stream'}>
          <span className="mos-status-dot" />
          <span>{currentUser ? 'SSE' : 'OFFLINE'}</span>
        </span>

        <ExtensionSlot slot="header-right" />

        {currentUser ? (
          <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
            <button
              type="button"
              className="mos-user-btn"
              title="Account settings"
              aria-label="Account settings"
              onClick={() => window.dispatchEvent(new CustomEvent('MODULAR_OS_OPEN_PROFILE'))}
            >
              {currentUser.avatar ? (
                <img src={currentUser.avatar} alt={currentUser.displayName} />
              ) : (
                <span
                  aria-hidden="true"
                  style={{
                    width: '22px',
                    height: '22px',
                    display: 'inline-flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    borderRadius: '3px',
                    background: 'var(--bg-3)',
                    border: '1px solid var(--border-2)',
                    color: 'var(--text-0)',
                    fontFamily: 'var(--font-mono)',
                    fontSize: '10px',
                    fontWeight: 600,
                    flexShrink: 0,
                  }}
                >
                  {(currentUser.displayName || currentUser.email || 'U')
                    .trim()
                    .split(/\s+/)
                    .slice(0, 2)
                    .map((p) => p[0]?.toUpperCase() || '')
                    .join('')}
                </span>
              )}
              <span className="mos-user-name" style={{ fontWeight: 500 }}>{currentUser.displayName}</span>
              <span className="mos-tag">{currentUser.globalRole}</span>
            </button>

            <button
              type="button"
              onClick={handleLogout}
              title="Sign out"
              aria-label="Sign out"
              className="mos-btn mos-btn-ghost mos-btn-icon"
            >
              <LogOut size={15} />
            </button>
          </div>
        ) : (
          <button type="button" onClick={() => CoreAuth.requireLogin()} className="mos-btn mos-btn-primary mos-btn-sm">
            <LogIn size={13} /> Sign In
          </button>
        )}
      </div>
    </header>
  );
}
