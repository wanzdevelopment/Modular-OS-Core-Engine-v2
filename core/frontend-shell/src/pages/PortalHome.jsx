import React, { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { CoreAuth } from '@modular-os/bridge';
import { ArrowUpRight, Cpu, Home, Layers, Lock, PlusCircle, Radio, Search, Shield, Sliders, XCircle } from 'lucide-react';
import { api } from '../api/apiClient';
import { TYPE_BADGE_CLASS } from '../components/admin/adminStyles';

const FILTERS = [
  { id: 'all', label: 'Tất cả' },
  { id: 'iframe', label: 'Iframe' },
  { id: 'federation', label: 'Federation' },
  { id: 'web-component', label: 'Web Component' },
];

export function PortalHome({ modules = [], defaultHomeModule = null, onRefresh }) {
  const [query, setQuery] = useState('');
  const [typeFilter, setTypeFilter] = useState('all');
  const isSuperAdmin = CoreAuth.getUser()?.globalRole === 'super_admin';

  const handleUnsetHome = async (e, id) => {
    e.preventDefault();
    e.stopPropagation();
    try {
      await api.put(`/admin/modules/${id}/unset-home`);
      onRefresh?.();
    } catch (err) {
      alert('Lỗi: ' + err.message);
    }
  };

  const filteredModules = useMemo(() => {
    const q = query.trim().toLowerCase();
    return modules.filter((m) => {
      const matchType = typeFilter === 'all' || m.frontend_type === typeFilter;
      const matchQuery = !q || m.name.toLowerCase().includes(q) || m.module_id.toLowerCase().includes(q);
      return matchType && matchQuery;
    });
  }, [modules, query, typeFilter]);

  const protectedCount = modules.filter((m) => m.requires_auth).length;

  return (
    <div className="mos-container">
      {defaultHomeModule && (
        <div className="mos-banner">
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.85rem' }}>
            <div className="mos-stat-icon" style={{ background: 'var(--accent-soft)', color: '#a5b4fc', borderRadius: '50%' }}>
              <Home size={18} />
            </div>
            <div>
              <div style={{ fontSize: '0.9rem', fontWeight: 700, color: '#f1f5f9' }}>
                Module [{defaultHomeModule.name}] đang chiếm quyền Trang chủ (/)
              </div>
              <div style={{ fontSize: '0.78rem', color: 'var(--text-muted)' }}>
                Khách truy cập đường dẫn gốc (/) sẽ vào thẳng module này.
              </div>
            </div>
          </div>

          <div style={{ display: 'flex', gap: '0.6rem', flexWrap: 'wrap' }}>
            <Link to="/" className="mos-btn mos-btn-primary mos-btn-sm">
              Mở Trang Chủ <ArrowUpRight size={14} />
            </Link>
            {isSuperAdmin && (
              <button onClick={(e) => handleUnsetHome(e, defaultHomeModule.id)} className="mos-btn mos-btn-danger mos-btn-sm">
                <XCircle size={14} /> Hủy Ủy Quyền
              </button>
            )}
          </div>
        </div>
      )}

      <section className="mos-hero">
        <div className="mos-hero-eyebrow">
          <Radio size={13} className="animate-pulse" />
          Modular-OS v2.0 • Anti-Mesh & Zero-Trust Engine
        </div>
        <h1>Trung tâm Module & Dịch vụ Vệ tinh</h1>
        <p>
          Mọi module được lắp ráp độc lập, giao tiếp phi tập trung qua Redis Pub/Sub SSE Gateway và cô lập tuyệt đối khỏi lõi Microkernel.
        </p>
      </section>

      <div className="mos-stat-grid">
        <div className="mos-stat-card">
          <div className="mos-stat-icon" style={{ background: 'var(--accent-soft)', color: '#a5b4fc' }}>
            <Layers size={20} />
          </div>
          <div>
            <div className="mos-stat-label">Modules đang bật</div>
            <div className="mos-stat-value">{modules.length}</div>
          </div>
        </div>

        <div className="mos-stat-card">
          <div className="mos-stat-icon" style={{ background: 'var(--success-soft)', color: '#6ee7b7' }}>
            <Home size={20} />
          </div>
          <div>
            <div className="mos-stat-label">Trang chủ mặc định</div>
            <div className="mos-stat-value" style={{ fontSize: '1rem' }}>
              {defaultHomeModule ? defaultHomeModule.module_id : 'Portal Hub'}
            </div>
          </div>
        </div>

        <div className="mos-stat-card">
          <div className="mos-stat-icon" style={{ background: 'var(--danger-soft)', color: '#fca5a5' }}>
            <Lock size={20} />
          </div>
          <div>
            <div className="mos-stat-label">Yêu cầu CAMS Auth</div>
            <div className="mos-stat-value">{protectedCount}</div>
          </div>
        </div>
      </div>

      <div className="mos-toolbar">
        <div className="mos-search-wrap">
          <Search size={15} className="mos-search-icon" />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Tìm module theo tên hoặc ID..."
            aria-label="Tìm kiếm module"
            className="mos-input mos-input-icon"
          />
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', flexWrap: 'wrap' }}>
          <div className="mos-filter-group" role="tablist" aria-label="Lọc loại module">
            {FILTERS.map((f) => (
              <button
                key={f.id}
                role="tab"
                aria-selected={typeFilter === f.id}
                onClick={() => setTypeFilter(f.id)}
                className={`mos-filter-pill ${typeFilter === f.id ? 'is-active' : ''}`}
              >
                {f.label}
              </button>
            ))}
          </div>

          <Link to="/admin/registry" className="mos-btn mos-btn-accent-soft">
            <Sliders size={14} /> Quản Trị Lõi
          </Link>
        </div>
      </div>

      {filteredModules.length === 0 ? (
        <div className="mos-card" style={{ padding: '4rem 2rem', textAlign: 'center', borderStyle: 'dashed' }}>
          <Layers size={44} style={{ color: 'var(--text-dim)', marginBottom: '0.9rem' }} />
          <p style={{ color: 'var(--text-muted)', margin: '0 0 1.25rem' }}>
            {modules.length === 0
              ? 'Hiện chưa có module nào được kích hoạt trong Kernel Registry.'
              : 'Không tìm thấy module khớp với bộ lọc hiện tại.'}
          </p>
          {modules.length === 0 ? (
            <Link to="/admin/registry" className="mos-btn mos-btn-primary">
              <PlusCircle size={16} /> Thêm Module Mới
            </Link>
          ) : (
            <button onClick={() => { setQuery(''); setTypeFilter('all'); }} className="mos-btn mos-btn-secondary">
              Xóa bộ lọc
            </button>
          )}
        </div>
      ) : (
        <div className="mos-module-grid">
          {filteredModules.map((m) => (
            <Link key={m.id} to={`/m/${m.module_id}`} className={`mos-module-card ${m.is_default_home ? 'is-home' : ''}`}>
              <div>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '0.75rem', marginBottom: '1.15rem' }}>
                  <div className="mos-stat-icon" style={{ background: 'var(--accent-soft)', color: '#a5b4fc' }}>
                    <Cpu size={22} />
                  </div>
                  <div style={{ display: 'flex', gap: '0.35rem', flexWrap: 'wrap', justifyContent: 'flex-end' }}>
                    {m.is_default_home && <span className="mos-badge mos-badge-success">Trang Chủ</span>}
                    <span className={`mos-badge ${TYPE_BADGE_CLASS[m.frontend_type] || 'mos-badge-iframe'}`}>
                      {m.frontend_type}
                    </span>
                    {m.requires_auth && (
                      <span className="mos-badge mos-badge-danger">
                        <Shield size={10} /> CAMS
                      </span>
                    )}
                  </div>
                </div>

                <h3 style={{ margin: '0 0 0.35rem', fontSize: '1.15rem', fontWeight: 700, color: '#f8fafc' }}>
                  {m.name}
                </h3>
                <code style={{ fontSize: '0.75rem', color: 'var(--text-dim)' }}>{m.module_id}</code>
              </div>

              <div style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                marginTop: '1.5rem',
                paddingTop: '0.95rem',
                borderTop: '1px solid rgba(148, 163, 184, 0.1)',
                color: '#a5b4fc',
                fontSize: '0.84rem',
                fontWeight: 700,
              }}>
                <span>Khởi chạy module</span>
                <ArrowUpRight size={16} />
              </div>
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}
