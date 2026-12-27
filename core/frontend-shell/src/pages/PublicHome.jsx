import React from 'react';
import { Link } from 'react-router-dom';
import { CoreAuth } from '@modular-os/bridge';
import { ArrowRight } from 'lucide-react';
import { useBootstrap } from '../core/BootstrapContext';

/**
 * PublicHome: Clean landing page at / when no default home module is delegated.
 */
export function PublicHome() {
  const { modules, site } = useBootstrap();
  const user = CoreAuth.getUser();
  const isPrivileged = user?.globalRole === 'super_admin' || user?.globalRole === 'admin';

  if (site?.maintenance_mode && !isPrivileged) {
    return (
      <div style={{ display: 'grid', placeItems: 'center', padding: '64px 24px' }}>
        <div className="mos-panel" style={{ maxWidth: '460px', width: '100%', padding: '24px' }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '12px' }}>
            <strong style={{ fontSize: '16px', color: 'var(--text-0)' }}>{site?.site_name || 'ModularOS'}</strong>
            <span className="mos-status is-warn">
              <span className="mos-status-dot" />
              maintenance
            </span>
          </div>
          <p style={{ margin: '0 0 18px', fontSize: '13px', color: 'var(--text-1)', lineHeight: 1.55 }}>
            {site?.site_tagline || 'This site is temporarily offline for scheduled maintenance.'}
          </p>
          <button type="button" onClick={() => CoreAuth.requireLogin()} className="mos-btn mos-btn-secondary mos-btn-sm">
            Sign In
          </button>
        </div>
      </div>
    );
  }

  const publicModules = modules.filter((m) => !m.requires_auth);

  return (
    <div style={{ maxWidth: '960px', margin: '0 auto', padding: '48px 24px' }}>
      <div style={{ marginBottom: '32px', borderBottom: '1px solid var(--border)', paddingBottom: '20px' }}>
        <h1 className="mos-page-title" style={{ marginBottom: '6px' }}>
          {site?.site_name || 'ModularOS'}
        </h1>
        <p className="mos-page-desc" style={{ margin: 0 }}>
          {site?.site_tagline || 'Microkernel Website Engine'}
        </p>
      </div>

      {publicModules.length === 0 ? (
        <div className="mos-panel" style={{ padding: '28px 20px', textAlign: 'center' }}>
          <p style={{ margin: 0, fontSize: '13px', color: 'var(--text-1)' }}>
            No public pages are currently published.
          </p>
        </div>
      ) : (
        <div className="mos-directory">
          {publicModules.map((m) => (
            <Link key={m.id} to={`/m/${m.module_id}`} className="mos-dir-item">
              <div className="mos-dir-head">
                <h2 className="mos-dir-name">{m.name}</h2>
              </div>
              <div className="mos-dir-foot">
                <span className="mos-status is-ok">
                  <span className="mos-status-dot" />
                  available
                </span>
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                  Open <ArrowRight size={13} />
                </span>
              </div>
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}

export default PublicHome;
