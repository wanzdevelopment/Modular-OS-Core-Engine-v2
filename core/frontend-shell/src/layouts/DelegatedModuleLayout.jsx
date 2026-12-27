import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { CoreAuth } from '@modular-os/bridge';
import { UniversalModuleLoader } from '../components/UniversalModuleLoader';
import { useBootstrap } from '../core/BootstrapContext';

function getCurrentUserRole() {
  return CoreAuth.getUser()?.globalRole || null;
}

/**
 * DelegatedModuleLayout: Renders a module as a standalone edge-to-edge page (/ or /m/:moduleId).
 */
export function DelegatedModuleLayout({ moduleConfig, pageTitle }) {
  const [role, setRole] = useState(() => getCurrentUserRole());
  const { site } = useBootstrap();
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
    if (pageTitle) {
      document.title = pageTitle;
      return;
    }
    const tagline = site?.site_tagline || '';
    document.title = tagline ? `${siteName} — ${tagline}` : siteName;
  }, [pageTitle, site?.site_name, site?.site_tagline, site?.maintenance_mode, isPrivileged]);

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

  return (
    <div style={{ width: '100%', minHeight: '100vh', margin: 0, padding: 0, position: 'relative' }}>
      <UniversalModuleLoader moduleConfig={moduleConfig} fullscreen={true} />

      {isPrivileged && (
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
  );
}

export default DelegatedModuleLayout;
