import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { CoreAuth } from '@modular-os/bridge';
import { UniversalModuleLoader } from '../components/UniversalModuleLoader';

function isCurrentUserSuperAdmin() {
  const user = CoreAuth.getUser();
  return user?.globalRole === 'super_admin';
}

/**
 * DelegatedModuleLayout: Fullscreen container for a module assigned as root homepage (/).
 */
export function DelegatedModuleLayout({ moduleConfig }) {
  const [isSuperAdmin, setIsSuperAdmin] = useState(() => isCurrentUserSuperAdmin());
  const navigate = useNavigate();

  useEffect(() => {
    const handleAuthChange = () => setIsSuperAdmin(isCurrentUserSuperAdmin());
    window.addEventListener('MODULAR_OS_AUTH_CHANGED', handleAuthChange);
    window.addEventListener('storage', handleAuthChange);
    return () => {
      window.removeEventListener('MODULAR_OS_AUTH_CHANGED', handleAuthChange);
      window.removeEventListener('storage', handleAuthChange);
    };
  }, []);

  if (!moduleConfig) return null;

  return (
    <div style={{ width: '100vw', height: '100vh', margin: 0, padding: 0, overflow: 'hidden', position: 'relative', background: 'var(--bg-0)' }}>
      <UniversalModuleLoader moduleConfig={moduleConfig} fullscreen={true} />

      {isSuperAdmin && (
        <div style={{ position: 'fixed', bottom: '16px', right: '16px', zIndex: 999999 }}>
          <button
            type="button"
            onClick={() => navigate('/admin/registry')}
            title="Open ModularOS Control Plane"
            className="mos-dock-btn"
          >
            <span className="mos-dock-square" />
            <span className="mos-dock-label">Control Plane</span>
          </button>
        </div>
      )}
    </div>
  );
}

export default DelegatedModuleLayout;
