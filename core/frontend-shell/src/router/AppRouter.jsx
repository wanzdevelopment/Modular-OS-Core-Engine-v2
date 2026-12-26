import React from 'react';
import { Routes, Route, useParams, Navigate, Link } from 'react-router-dom';
import { ArrowLeft, Loader2, Sliders } from 'lucide-react';
import { PortalHome } from '../pages/PortalHome';
import { AdminDashboard } from '../pages/AdminDashboard';
import { UniversalModuleLoader } from '../components/UniversalModuleLoader';
import { AdminLayout } from '../layouts/AdminLayout';
import { DelegatedModuleLayout } from '../layouts/DelegatedModuleLayout';
import { useBootstrap } from '../core/BootstrapContext';
import { TYPE_TAG_CLASS } from '../components/admin/adminStyles';

function ModuleRouteWrapper({ modules }) {
  const { moduleId } = useParams();
  const moduleConfig = modules.find((m) => m.module_id === moduleId);

  if (!moduleConfig) {
    return (
      <div className="mos-workspace">
        <div className="mos-callout is-err">
          <div>
            <strong style={{ display: 'block', marginBottom: '4px' }}>Module unavailable</strong>
            <span style={{ color: 'var(--text-1)' }}>
              No active entry found for <code>{moduleId}</code> in the module registry.
            </span>
          </div>
          <Link to="/admin/hub" className="mos-btn mos-btn-secondary mos-btn-sm">
            <ArrowLeft size={13} /> Portal Hub
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="mos-module-stage">
      <div className="mos-module-meta">
        <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
          <strong style={{ fontSize: '14px', fontWeight: 600 }}>{moduleConfig.name}</strong>
          <code style={{ fontSize: '12px', color: 'var(--text-1)' }}>{moduleConfig.module_id}</code>
          <span className={`mos-tag ${TYPE_TAG_CLASS[moduleConfig.frontend_type] || ''}`}>
            {moduleConfig.frontend_type}
          </span>
          <span style={{ fontSize: '11px', fontFamily: 'var(--font-mono)', color: 'var(--text-2)' }}>
            {moduleConfig.remote_entry_url}
          </span>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
          <Link to="/admin/hub" className="mos-btn mos-btn-ghost mos-btn-sm">
            <ArrowLeft size={13} /> Hub
          </Link>
          <Link to="/admin/registry?tab=modules" className="mos-btn mos-btn-secondary mos-btn-sm">
            <Sliders size={13} /> Registry
          </Link>
        </div>
      </div>

      <UniversalModuleLoader moduleConfig={moduleConfig} />
    </div>
  );
}

export function AppRouter() {
  const { modules, defaultHomeModule, isLoading, refresh: fetchModules } = useBootstrap();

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
            <Navigate to="/admin/hub" replace />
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
        <Route path="module-view/:moduleId" element={<ModuleRouteWrapper modules={modules} />} />
      </Route>

      <Route path="/portal" element={<Navigate to="/admin/hub" replace />} />
      <Route path="/core-admin" element={<Navigate to="/admin/registry" replace />} />
      <Route path="/m/:moduleId" element={<AdminLayout><ModuleRouteWrapper modules={modules} /></AdminLayout>} />
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}

export default AppRouter;
