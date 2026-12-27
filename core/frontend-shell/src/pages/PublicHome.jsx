import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { CoreAuth } from '@modular-os/bridge';
import { useBootstrap } from '../core/BootstrapContext';

/**
 * PublicHome: Standalone maintenance screen shown at / when no module is set as default home.
 */
export function PublicHome() {
  const { site } = useBootstrap();
  const [user, setUser] = useState(() => CoreAuth.getUser());

  useEffect(() => {
    const onAuth = () => setUser(CoreAuth.getUser());
    window.addEventListener('MODULAR_OS_AUTH_CHANGED', onAuth);
    return () => window.removeEventListener('MODULAR_OS_AUTH_CHANGED', onAuth);
  }, []);

  useEffect(() => {
    document.title = `${site?.site_name || 'ModularOS'} — Maintenance`;
  }, [site?.site_name]);

  const isSuperAdmin = user?.globalRole === 'super_admin';

  return (
    <main style={{ minHeight: '100vh', display: 'grid', placeItems: 'center', padding: '24px', background: 'var(--bg-0)' }}>
      <div className="mos-panel" style={{ maxWidth: '460px', width: '100%', padding: '24px' }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '14px' }}>
          <strong style={{ fontSize: '15px', color: 'var(--text-0)' }}>{site?.site_name || 'ModularOS'}</strong>
          <span className="mos-status is-warn">
            <span className="mos-status-dot" />
            maintenance
          </span>
        </div>

        <h1 style={{ margin: '0 0 8px', fontSize: '17px', fontWeight: 600, color: 'var(--text-0)' }}>
          System Under Maintenance
        </h1>
        <p style={{ margin: '0 0 18px', fontSize: '13px', color: 'var(--text-1)', lineHeight: 1.55 }}>
          This site is currently undergoing scheduled maintenance. Please check back later.
        </p>

        {isSuperAdmin && (
          <>
            <p style={{ margin: '0 0 16px', fontSize: '12px', color: 'var(--text-2)', lineHeight: 1.5 }}>
              No module is currently assigned as the Default Home page.
            </p>
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
              <Link to="/admin/registry" className="mos-btn mos-btn-primary mos-btn-sm">
                Control Plane
              </Link>
            </div>
          </>
        )}
      </div>
    </main>
  );
}

export default PublicHome;
