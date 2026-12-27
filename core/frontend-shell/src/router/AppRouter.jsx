import React, { useEffect } from 'react';
import { Routes, Route, useParams, Navigate, Link } from 'react-router-dom';
import { ArrowLeft, Loader2 } from 'lucide-react';
import { CoreAuth } from '@modular-os/bridge';
import { PortalHome } from '../pages/PortalHome';
import { PublicHome } from '../pages/PublicHome';
import { AdminDashboard } from '../pages/AdminDashboard';
import { AdminLayout } from '../layouts/AdminLayout';
import { DelegatedModuleLayout } from '../layouts/DelegatedModuleLayout';
import { useBootstrap } from '../core/BootstrapContext';

function ModuleRouteWrapper({ modules, site }) {
  const { moduleId } = useParams();
  const user = CoreAuth.getUser();
  const isPrivileged = user?.globalRole === 'super_admin' || user?.globalRole === 'admin';
  const isSuperAdmin = user?.globalRole === 'super_admin';
  const moduleConfig = modules.find((m) => m.module_id === moduleId);
  const siteName = site?.site_name || 'ModularOS';

  useEffect(() => {
    if (!moduleConfig) {
      document.title = site?.maintenance_mode && !isPrivileged ? `${siteName} — Maintenance` : siteName;
    }
  }, [moduleConfig, site?.maintenance_mode, siteName, isPrivileged]);

  if (site?.maintenance_mode && !isPrivileged) {
    return (
      <div style={{ minHeight: '100vh', display: 'grid', placeItems: 'center', padding: '24px', background: 'var(--bg-0)' }}>
        <div className="mos-panel" style={{ maxWidth: '460px', width: '100%', padding: '24px' }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '12px' }}>
            <strong style={{ fontSize: '16px', color: 'var(--text-0)' }}>{siteName}</strong>
            <span className="mos-status is-warn">
              <span className="mos-status-dot" />
              maintenance
            </span>
          </div>
          <p style={{ margin: 0, fontSize: '13px', color: 'var(--text-1)', lineHeight: 1.55 }}>
            Public access to module <code>{moduleId}</code> is temporarily paused.
          </p>
        </div>
      </div>
    );
  }

  if (!moduleConfig) {
    return (
      <div style={{ minHeight: '100vh', display: 'grid', placeItems: 'center', padding: '24px', background: 'var(--bg-0)' }}>
        <div className="mos-panel" style={{ maxWidth: '460px', width: '100%', padding: '24px' }}>
          <strong style={{ display: 'block', marginBottom: '6px', fontSize: '15px', color: 'var(--text-0)' }}>
            Module unavailable
          </strong>
          <p style={{ margin: '0 0 18px', fontSize: '13px', color: 'var(--text-1)', lineHeight: 1.55 }}>
            The requested page is unavailable or requires authentication.
          </p>
          <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
            {!user && (
              <button type="button" onClick={() => CoreAuth.requireLogin()} className="mos-btn mos-btn-primary mos-btn-sm">
                Sign In
              </button>
            )}
            <Link to={isSuperAdmin ? '/admin/hub' : '/'} className="mos-btn mos-btn-secondary mos-btn-sm">
              <ArrowLeft size={13} /> {isSuperAdmin ? 'Portal Hub' : 'Home'}
            </Link>
          </div>
        </div>
      </div>
    );
  }

  return (
    <DelegatedModuleLayout
      moduleConfig={moduleConfig}
      pageTitle={`${moduleConfig.name} — ${siteName}`}
    />
  );
}

export function AppRouter() {
  const { modules, defaultHomeModule, site, isLoading, refresh: fetchModules } = useBootstrap();

  if (isLoading) {
    return (
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', minHeight: '100vh', gap: '10px', color: 'var(--text-1)', fontFamily: 'var(--font-mono)', fontSize: '12px' }}>
        <Loader2 size={16} className="animate-spin" style={{ color: 'var(--accent)' }} />
        <span>Initializing ModularOS v2 kernel shell...</span>
      </div>
    );
  }

  return (
    <Routes>
      <Route
        path="/"
        element={
          defaultHomeModule ? (
            <DelegatedModuleLayout moduleConfig={defaultHomeModule} />
          ) : (
            <PublicHome />
          )
        }
      />

      <Route path="/admin" element={<AdminLayout />}>
        <Route index element={<Navigate to="/admin/registry" replace />} />
        <Route
          path="hub"
          element={
            <PortalHome
              modules={modules}
              defaultHomeModule={defaultHomeModule}
              onRefresh={fetchModules}
            />
          }
        />
        <Route path="registry" element={<AdminDashboard onRefresh={fetchModules} />} />
      </Route>

      <Route
        path="/m/:moduleId"
        element={<ModuleRouteWrapper modules={modules} site={site} />}
      />
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}

export default AppRouter;
