import React, { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { CoreAuth } from '@modular-os/bridge';
import { UniversalModuleLoader } from '../components/UniversalModuleLoader';
import { useBootstrap } from '../core/BootstrapContext';

function getCurrentUserRole() {
  return CoreAuth.getUser()?.globalRole || null;
}

/**
 * DelegatedModuleLayout: Renders the delegated root homepage (/) with optional public nav & maintenance gate.
 */
export function DelegatedModuleLayout({ moduleConfig }) {
  const [role, setRole] = useState(() => getCurrentUserRole());
  const { modules, site } = useBootstrap();
  const navigate = useNavigate();

  useEffect(() => {
    const handleAuthChange = () => setRole(getCurrentUserRole());
    window.addEventListener('MODULAR_OS_AUTH_CHANGED', handleAuthChange);
    window.addEventListener('storage', handleAuthChange);
    return () => {
      window.removeEventListener('MODULAR_OS_AUTH_CHANGED', handleAuthChange);
      window.removeEventListener('storage', handleAuthChange);
    };
  }, []);

  const isPrivileged = role === 'super_admin' || role === 'admin';
  const isSuperAdmin = role === 'super_admin';

  useEffect(() => {
    const siteName = site?.site_name || 'ModularOS';
    if (site?.maintenance_mode && !isPrivileged) {
      document.title = `${siteName} — Maintenance`;
      return;
    }
    const tagline = site?.site_tagline || '';
    document.title = tagline ? `${siteName} — ${tagline}` : siteName;
  }, [site?.site_name, site?.site_tagline, site?.maintenance_mode, isPrivileged]);

  if (site?.maintenance_mode && !isPrivileged) {
    return (
      <div style={{ minHeight: '100vh', display: 'grid', placeItems: 'center', padding: '24px', background: 'var(--bg-0)' }}>
        <div className="mos-panel" style={{ maxWidth: '460px', width: '100%', padding: '24px' }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '12px' }}>
            <strong style={{ fontSize: '16px', color: 'var(--text-0)' }}>{site.site_name || 'ModularOS'}</strong>
            <span className="mos-status is-warn">
              <span className="mos-status-dot" />
              maintenance
            </span>
          </div>
          <p style={{ margin: 0, fontSize: '13px', color: 'var(--text-1)', lineHeight: 1.55 }}>
            {site.site_tagline || 'This site is temporarily offline for scheduled maintenance.'}
          </p>
        </div>
      </div>
    );
  }

  if (!moduleConfig) return null;

  const activeIds = new Set(modules.map((m) => m.module_id));
  const navItems = Array.isArray(site?.public_nav)
    ? site.public_nav.filter((item) => item?.module_id && activeIds.has(item.module_id))
    : [];

  return (
    <div style={{ width: '100vw', height: '100vh', margin: 0, padding: 0, overflow: 'hidden', display: 'flex', flexDirection: 'column', background: 'var(--bg-0)' }}>
      {navItems.length > 0 && (
        <header style={{ height: '44px', flexShrink: 0, display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '0 16px', background: 'var(--bg-1)', borderBottom: '1px solid var(--border)' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '18px', minWidth: 0 }}>
            <Link to="/" style={{ fontSize: '13px', fontWeight: 600, color: 'var(--text-0)', textDecoration: 'none', whiteSpace: 'nowrap' }}>
              {site.site_name || 'ModularOS'}
            </Link>
            <nav style={{ display: 'flex', alignItems: 'center', gap: '4px', overflowX: 'auto' }} aria-label="Public Navigation">
              {navItems.map((item) => (
                <Link key={`${item.module_id}-${item.label}`} to={`/m/${item.module_id}`} className="mos-btn mos-btn-ghost mos-btn-sm" style={{ whiteSpace: 'nowrap' }}>
                  {item.label}
                </Link>
              ))}
            </nav>
          </div>
          {(isSuperAdmin || isPrivileged) && (
            <button type="button" onClick={() => navigate(isSuperAdmin ? '/admin/registry' : '/admin/hub')} className="mos-btn mos-btn-secondary mos-btn-sm">
              {isSuperAdmin ? 'Control Plane' : 'Portal Hub'}
            </button>
          )}
        </header>
      )}

      <div style={{ flex: 1, position: 'relative', minHeight: 0 }}>
        <UniversalModuleLoader moduleConfig={moduleConfig} fullscreen={true} />

        {isPrivileged && navItems.length === 0 && (
          <div style={{ position: 'fixed', bottom: '16px', right: '16px', zIndex: 999999 }}>
            <button
              type="button"
              onClick={() => navigate(isSuperAdmin ? '/admin/registry' : '/admin/hub')}
              title={isSuperAdmin ? 'Open ModularOS Control Plane' : 'Open Portal Hub'}
              className="mos-dock-btn"
            >
              <span className="mos-dock-square" />
              <span className="mos-dock-label">{isSuperAdmin ? 'Control Plane' : 'Portal Hub'}</span>
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

export default DelegatedModuleLayout;
