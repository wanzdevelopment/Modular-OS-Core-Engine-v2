import React, { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { CoreAuth } from '@modular-os/bridge';
import { ArrowRight, ExternalLink, Search, Sliders, X } from 'lucide-react';
import { api } from '../api/apiClient';
import { useBootstrap } from '../core/BootstrapContext';
import { TYPE_TAG_CLASS } from '../components/admin/adminStyles';

const FILTERS = [
  { id: 'all', label: 'All' },
  { id: 'iframe', label: 'iframe' },
  { id: 'federation', label: 'federation' },
  { id: 'web-component', label: 'web-component' },
];

export function PortalHome({ modules = [], defaultHomeModule = null, onRefresh }) {
  const [query, setQuery] = useState('');
  const [typeFilter, setTypeFilter] = useState('all');
  const [actionError, setActionError] = useState('');
  const { activeExtensions } = useBootstrap();
  const isSuperAdmin = CoreAuth.getUser()?.globalRole === 'super_admin';

  const handleUnsetHome = async (id) => {
    setActionError('');
    try {
      await api.put(`/admin/modules/${id}/unset-home`);
      onRefresh?.();
    } catch (err) {
      setActionError(err.message || 'Failed to unset default home.');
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

  const authCount = modules.filter((m) => m.requires_auth).length;

  return (
    <div className="mos-workspace">
      <div className="mos-page-head">
        <div>
          <h1 className="mos-page-title">Portal Hub</h1>
          <p className="mos-page-desc">
            Active micro-frontends registered in the ModularOS kernel. Modules communicate exclusively through the Redis Event Bus.
          </p>
        </div>

        <Link
          to={isSuperAdmin ? '/admin/registry?tab=modules' : '/admin/registry?tab=health'}
          className="mos-btn mos-btn-secondary"
        >
          <Sliders size={14} /> {isSuperAdmin ? 'Manage Registry' : 'Health & Logs'}
        </Link>
      </div>

      <div className="mos-telemetry-bar">
        <div className="mos-metric">
          <span className="mos-metric-label">Active Modules</span>
          <span className="mos-metric-value">{modules.length}</span>
        </div>
        <div className="mos-metric">
          <span className="mos-metric-label">Default Home</span>
          <span className="mos-metric-value">{defaultHomeModule ? defaultHomeModule.module_id : 'maintenance'}</span>
        </div>
        <div className="mos-metric">
          <span className="mos-metric-label">Auth Required</span>
          <span className="mos-metric-value">{authCount}</span>
        </div>
        <div className="mos-metric">
          <span className="mos-metric-label">Core Extensions</span>
          <span className="mos-metric-value">{activeExtensions.size}</span>
        </div>
      </div>

      {actionError && (
        <div className="mos-callout is-err" role="alert">
          <span>{actionError}</span>
          <button type="button" onClick={() => setActionError('')} className="mos-btn mos-btn-ghost mos-btn-sm">Dismiss</button>
        </div>
      )}

      {defaultHomeModule && (
        <div className="mos-callout is-accent">
          <div>
            <strong style={{ display: 'block', marginBottom: '2px' }}>
              Root route (/) delegated to <code>{defaultHomeModule.module_id}</code>
            </strong>
            <span style={{ color: 'var(--text-1)', fontSize: '12.5px' }}>
              Public visitors are routed directly to {defaultHomeModule.name}.
            </span>
          </div>
          <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
            <Link to="/" className="mos-btn mos-btn-primary mos-btn-sm">
              <ExternalLink size={12} /> Open Root
            </Link>
            {isSuperAdmin && (
              <button type="button" onClick={() => handleUnsetHome(defaultHomeModule.id)} className="mos-btn mos-btn-danger mos-btn-sm">
                <X size={12} /> Unset Home
              </button>
            )}
          </div>
        </div>
      )}

      <div className="mos-toolbar">
        <div className="mos-toolbar-group">
          <div className="mos-search-box">
            <Search size={14} className="mos-search-icon" />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Filter by module name or ID..."
              aria-label="Filter modules"
              className="mos-input mos-input-icon"
            />
          </div>

          <div className="mos-segmented" role="tablist" aria-label="Filter by mount type">
            {FILTERS.map((f) => (
              <button
                key={f.id}
                type="button"
                role="tab"
                aria-selected={typeFilter === f.id}
                onClick={() => setTypeFilter(f.id)}
                className={`mos-seg-btn ${typeFilter === f.id ? 'is-active' : ''}`}
              >
                {f.label}
              </button>
            ))}
          </div>
        </div>

        <span className="mos-mono" style={{ fontSize: '11.5px', color: 'var(--text-2)' }}>
          Showing {filteredModules.length} of {modules.length}
        </span>
      </div>

      {filteredModules.length === 0 ? (
        <div className="mos-panel" style={{ padding: '32px 18px', textAlign: 'center' }}>
          <p style={{ margin: '0 0 12px', color: 'var(--text-1)', fontSize: '13px' }}>
            {modules.length === 0
              ? 'No active modules in the kernel registry.'
              : 'No modules match the current filter.'}
          </p>
          {modules.length === 0 ? (
            <Link to="/admin/registry?tab=modules" className="mos-btn mos-btn-primary mos-btn-sm">
              Register Module
            </Link>
          ) : (
            <button type="button" onClick={() => { setQuery(''); setTypeFilter('all'); }} className="mos-btn mos-btn-secondary mos-btn-sm">
              Clear Filter
            </button>
          )}
        </div>
      ) : (
        <div className="mos-directory">
          {filteredModules.map((m) => (
            <Link key={m.id} to={`/m/${m.module_id}`} className={`mos-dir-item ${m.is_default_home ? 'is-home' : ''}`}>
              <div>
                <div className="mos-dir-head">
                  <div style={{ minWidth: 0 }}>
                    <h2 className="mos-dir-name">{m.name}</h2>
                    <span className="mos-dir-id">{m.module_id}</span>
                  </div>
                  <div style={{ display: 'flex', gap: '5px', flexWrap: 'wrap', justifyContent: 'flex-end' }}>
                    {m.is_default_home && <span className="mos-tag mos-tag-accent">HOME</span>}
                    <span className={`mos-tag ${TYPE_TAG_CLASS[m.frontend_type] || ''}`}>{m.frontend_type}</span>
                    {m.requires_auth && <span className="mos-tag mos-tag-err">AUTH</span>}
                  </div>
                </div>
                <div className="mos-dir-path" style={{ marginTop: '10px' }} title={m.remote_entry_url}>
                  {m.remote_entry_url}
                </div>
              </div>

              <div className="mos-dir-foot">
                <span className="mos-status is-ok">
                  <span className="mos-status-dot" />
                  active
                </span>
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                  Open module <ArrowRight size={13} />
                </span>
              </div>
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}
