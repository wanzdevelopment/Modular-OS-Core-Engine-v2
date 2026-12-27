import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { CoreAuth } from '@modular-os/bridge';
import { LogIn, LogOut, Sliders } from 'lucide-react';
import { api } from '../api/apiClient';
import { useBootstrap } from '../core/BootstrapContext';

/**
 * PublicLayout: Clean public shell for visitors (no admin sidebar or internal telemetry).
 */
export function PublicLayout({ children }) {
  const [currentUser, setCurrentUser] = useState(CoreAuth.getUser());
  const { modules, site } = useBootstrap();

  useEffect(() => {
    const onAuth = () => setCurrentUser(CoreAuth.getUser());
    window.addEventListener('MODULAR_OS_AUTH_CHANGED', onAuth);
    return () => window.removeEventListener('MODULAR_OS_AUTH_CHANGED', onAuth);
  }, []);

  const handleLogout = async () => {
    try {
      await api.post('/extensions/cams/logout');
    } catch {
      // Ignore already-expired errors during logout
    } finally {
      CoreAuth.clearSession();
    }
  };

  const isSuperAdmin = currentUser?.globalRole === 'super_admin';
  const isAdmin = currentUser?.globalRole === 'admin';
  const activeIds = new Set(modules.map((m) => m.module_id));
  const configuredNav = Array.isArray(site?.public_nav)
    ? site.public_nav.filter((item) => item?.module_id && activeIds.has(item.module_id))
    : [];
  const navItems = configuredNav.length > 0
    ? configuredNav
    : modules.filter((m) => !m.requires_auth).map((m) => ({ module_id: m.module_id, label: m.name }));

  return (
    <div style={{ minHeight: '100vh', display: 'flex', flexDirection: 'column', background: 'var(--bg-0)' }}>
      <header
        style={{
          height: '44px',
          flexShrink: 0,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: '16px',
          padding: '0 20px',
          background: 'var(--bg-1)',
          borderBottom: '1px solid var(--border)',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: '18px', minWidth: 0 }}>
          <Link
            to="/"
            style={{
              fontSize: '13px',
              fontWeight: 600,
              color: 'var(--text-0)',
              textDecoration: 'none',
              whiteSpace: 'nowrap',
            }}
          >
            {site?.site_name || 'ModularOS'}
          </Link>

          {navItems.length > 0 && (
            <nav style={{ display: 'flex', alignItems: 'center', gap: '4px', overflowX: 'auto' }} aria-label="Site Navigation">
              {navItems.map((item) => (
                <Link
                  key={`${item.module_id}-${item.label}`}
                  to={`/m/${item.module_id}`}
                  className="mos-btn mos-btn-ghost mos-btn-sm"
                  style={{ whiteSpace: 'nowrap' }}
                >
                  {item.label}
                </Link>
              ))}
            </nav>
          )}
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexShrink: 0 }}>
          {(isSuperAdmin || isAdmin) && (
            <Link to={isSuperAdmin ? '/admin/registry' : '/admin/hub'} className="mos-btn mos-btn-secondary mos-btn-sm">
              <Sliders size={12} /> {isSuperAdmin ? 'Control Plane' : 'Portal Hub'}
            </Link>
          )}

          {currentUser ? (
            <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
              <button
                type="button"
                className="mos-btn mos-btn-ghost mos-btn-sm"
                title="Account settings"
                aria-label="Account settings"
                onClick={() => window.dispatchEvent(new CustomEvent('MODULAR_OS_OPEN_PROFILE'))}
                style={{ whiteSpace: 'nowrap' }}
              >
                {currentUser.displayName || currentUser.email}
              </button>
              <button
                type="button"
                onClick={handleLogout}
                title="Sign out"
                aria-label="Sign out"
                className="mos-btn mos-btn-ghost mos-btn-icon"
              >
                <LogOut size={14} />
              </button>
            </div>
          ) : (
            <button type="button" onClick={() => CoreAuth.requireLogin()} className="mos-btn mos-btn-secondary mos-btn-sm">
              <LogIn size={12} /> Sign In
            </button>
          )}
        </div>
      </header>

      <main style={{ flex: 1, minHeight: 0, width: '100%' }}>
        {children}
      </main>
    </div>
  );
}

export default PublicLayout;
