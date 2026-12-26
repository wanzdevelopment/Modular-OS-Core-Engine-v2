import React from 'react';
import { Edit, Home, Key, Plus, Power, Trash2, Upload } from 'lucide-react';
import { TYPE_TAG_CLASS } from './adminStyles';

export function ModulesTab({
  modules,
  actionLoading,
  onAdd,
  onImport,
  onEdit,
  onOpenCredentials,
  onToggle,
  onSetHome,
  onUnsetHome,
  onDelete,
}) {
  return (
    <div>
      <div className="mos-toolbar">
        <span style={{ fontSize: '12.5px', color: 'var(--text-1)' }}>
          Registered satellite modules and runtime mount strategies.
        </span>
        <div style={{ display: 'inline-flex', gap: '8px', alignItems: 'center' }}>
          <button type="button" onClick={onImport} className="mos-btn mos-btn-secondary">
            <Upload size={14} /> Import Manifest
          </button>
          <button type="button" onClick={onAdd} className="mos-btn mos-btn-primary">
            <Plus size={14} /> Register Module
          </button>
        </div>
      </div>

      <div className="mos-table-wrap">
        <table className="mos-table">
          <thead>
            <tr>
              <th>Module</th>
              <th>Type</th>
              <th>Entry URL</th>
              <th>Secret</th>
              <th>Auth</th>
              <th>Home</th>
              <th>Status</th>
              <th style={{ textAlign: 'right' }}>Actions</th>
            </tr>
          </thead>
          <tbody>
            {modules.length === 0 ? (
              <tr>
                <td colSpan="8" style={{ padding: '28px', textAlign: 'center', color: 'var(--text-2)' }}>
                  No modules registered. Use "Register Module" to add one.
                </td>
              </tr>
            ) : (
              modules.map((m) => (
                <tr key={m.id}>
                  <td>
                    <div style={{ fontWeight: 600, color: 'var(--text-0)' }}>{m.name}</div>
                    <code style={{ fontSize: '11.5px', color: 'var(--text-1)' }}>{m.module_id}</code>
                  </td>

                  <td>
                    <span className={`mos-tag ${TYPE_TAG_CLASS[m.frontend_type] || ''}`}>
                      {m.frontend_type}
                    </span>
                  </td>

                  <td style={{ maxWidth: '210px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    <code style={{ fontSize: '11.5px', color: 'var(--text-1)' }} title={m.remote_entry_url}>
                      {m.remote_entry_url}
                    </code>
                  </td>

                  <td>
                    <code style={{ fontSize: '11.5px', color: 'var(--text-2)' }}>
                      {m.secret_key_preview || (m.has_secret ? 'encrypted' : '—')}
                    </code>
                  </td>

                  <td>
                    <span className={`mos-tag ${m.requires_auth ? 'mos-tag-err' : ''}`}>
                      {m.requires_auth ? 'JWT' : 'PUBLIC'}
                    </span>
                  </td>

                  <td>
                    {m.is_default_home ? (
                      <button
                        type="button"
                        onClick={() => onUnsetHome(m.id)}
                        disabled={actionLoading === `mod-unhome-${m.id}`}
                        className="mos-btn mos-btn-sm"
                        style={{ borderColor: 'var(--accent-border)', background: 'var(--accent-tint)', color: 'var(--accent)' }}
                        title="Unset default homepage"
                      >
                        <Home size={11} /> Home
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => onSetHome(m.id)}
                        disabled={!m.is_active || actionLoading === `mod-home-${m.id}`}
                        className="mos-btn mos-btn-ghost mos-btn-sm"
                        style={{ borderColor: 'var(--border)' }}
                      >
                        Set Home
                      </button>
                    )}
                  </td>

                  <td>
                    <span className={`mos-status ${m.is_active ? 'is-ok' : 'is-err'}`}>
                      <span className="mos-status-dot" />
                      {m.is_active ? 'active' : 'disabled'}
                    </span>
                  </td>

                  <td style={{ textAlign: 'right' }}>
                    <div style={{ display: 'inline-flex', gap: '4px', alignItems: 'center' }}>
                      <button type="button" onClick={() => onOpenCredentials(m)} title="HMAC credentials" className="mos-btn mos-btn-secondary mos-btn-sm">
                        <Key size={12} /> Key
                      </button>
                      <button type="button" onClick={() => onEdit(m)} title="Edit module" className="mos-btn mos-btn-secondary mos-btn-sm">
                        <Edit size={12} /> Edit
                      </button>
                      <button
                        type="button"
                        onClick={() => onToggle(m.id)}
                        disabled={actionLoading === `mod-toggle-${m.id}`}
                        className={`mos-btn mos-btn-sm ${m.is_active ? 'mos-btn-danger' : 'mos-btn-secondary'}`}
                      >
                        <Power size={12} /> {m.is_active ? 'Disable' : 'Enable'}
                      </button>
                      <button
                        type="button"
                        onClick={() => onDelete(m.id, m.name)}
                        disabled={actionLoading === `mod-del-${m.id}`}
                        title="Delete module"
                        aria-label={`Delete module ${m.name}`}
                        className="mos-btn mos-btn-ghost mos-btn-icon"
                      >
                        <Trash2 size={13} />
                      </button>
                    </div>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
