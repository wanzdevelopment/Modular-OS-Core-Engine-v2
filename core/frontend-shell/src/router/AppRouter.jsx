import React from 'react';
import { Routes, Route, useParams, Navigate, Link } from 'react-router-dom';
import { ArrowLeft, Loader2, Sliders } from 'lucide-react';
import { PortalHome } from '../pages/PortalHome';
import { AdminDashboard } from '../pages/AdminDashboard';
import { UniversalModuleLoader } from '../components/UniversalModuleLoader';
import { AdminLayout } from '../layouts/AdminLayout';
import { DelegatedModuleLayout } from '../layouts/DelegatedModuleLayout';
import { useBootstrap } from '../core/BootstrapContext';
import { TYPE_BADGE_CLASS } from '../components/admin/adminStyles';

function ModuleRouteWrapper({ modules }) {
  const { moduleId } = useParams();
  const moduleConfig = modules.find((m) => m.module_id === moduleId);

  if (!moduleConfig) {
    return (
      <div className="mos-container" style={{ textAlign: 'center', paddingTop: '6rem' }}>
        <div className="mos-card" style={{ maxWidth: '500px', margin: '0 auto', padding: '2.5rem' }}>
          <h2 style={{ color: '#fca5a5', fontSize: '1.35rem', margin: '0 0 0.6rem' }}>
            Module không tồn tại hoặc đang tắt
          </h2>
          <p style={{ color: 'var(--text-muted)', margin: '0 0 1.5rem', fontSize: '0.9rem' }}>
            Không tìm thấy module <code>{moduleId}</code> trong Core Registry.
          </p>
          <Link to="/admin/hub" className="mos-btn mos-btn-primary">
            <ArrowLeft size={15} /> Quay lại Portal Hub
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="mos-shell">
      <div className="mos-header">
        <div className="mos-header-inner" style={{ paddingTop: '0.6rem', paddingBottom: '0.6rem' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.65rem', flexWrap: 'wrap' }}>
            <Link to="/admin/hub" className="mos-btn mos-btn-ghost mos-btn-sm">
              <ArrowLeft size={14} /> Portal Hub
            </Link>
            <span style={{ color: 'var(--text-dim)' }}>/</span>
            <span style={{ fontSize: '0.9rem', color: '#f8fafc', fontWeight: 700 }}>{moduleConfig.name}</span>
            <code style={{ fontSize: '0.72rem', color: '#a5b4fc', background: 'var(--accent-soft)', padding: '0.15rem 0.45rem', borderRadius: '6px' }}>
              {moduleConfig.module_id}
            </code>
            <span className={`mos-badge ${TYPE_BADGE_CLASS[moduleConfig.frontend_type] || 'mos-badge-iframe'}`}>
              {moduleConfig.frontend_type}
            </span>
          </div>

          <Link to="/admin/registry" className="mos-btn mos-btn-secondary mos-btn-sm">
            <Sliders size={13} /> Quản Trị Lõi
          </Link>
        </div>
      </div>

      <div className="mos-main" style={{ padding: '1rem 1.25rem' }}>
        <UniversalModuleLoader moduleConfig={moduleConfig} />
      </div>
    </div>
  );
}

export function AppRouter() {
  const { modules, defaultHomeModule, isLoading, refresh: fetchModules } = useBootstrap();

  if (isLoading) {
    return (
      <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', minHeight: '100vh' }}>
        <Loader2 size={38} className="animate-spin" style={{ color: 'var(--accent)', marginBottom: '0.9rem' }} />
        <p style={{ color: 'var(--text-muted)', fontSize: '0.9rem', margin: 0 }}>
          Đang khởi tạo Modular-OS v2 Shell...
        </p>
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
      </Route>

      <Route path="/portal" element={<Navigate to="/admin/hub" replace />} />
      <Route path="/core-admin" element={<Navigate to="/admin/registry" replace />} />
      <Route path="/m/:moduleId" element={<ModuleRouteWrapper modules={modules} />} />
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}

export default AppRouter;
