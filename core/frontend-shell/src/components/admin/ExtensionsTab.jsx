import React from 'react';
import { Plus, Power, Trash2 } from 'lucide-react';

export function ExtensionsTab({ extensions, actionLoading, onAdd, onToggle, onDelete }) {
  return (
    <div>
      <div className="mos-toolbar">
        <span style={{ fontSize: '12.5px', color: 'var(--text-1)' }}>
          Core extensions enforced dynamically via <code>ext.active</code> middleware and shell slots.
        </span>
        <button type="button" onClick={onAdd} className="mos-btn mos-btn-primary">
          <Plus size={14} /> Register Extension
        </button>
      </div>

      <div className="mos-table-wrap">
        <table className="mos-table" style={{ minWidth: '580px' }}>
          <thead>
            <tr>
              <th>Identifier</th>
              <th>Name</th>
              <th>Status</th>
              <th style={{ textAlign: 'right' }}>Actions</th>
            </tr>
          </thead>
          <tbody>
            {extensions.length === 0 ? (
              <tr>
                <td colSpan="4" style={{ padding: '28px', textAlign: 'center', color: 'var(--text-2)' }}>
                  No extensions registered.
                </td>
              </tr>
            ) : (
              extensions.map((ext) => (
                <tr key={ext.id}>
                  <td>
                    <code style={{ fontSize: '12.5px', color: 'var(--text-0)', fontWeight: 500 }}>{ext.identifier}</code>
                  </td>
                  <td style={{ color: 'var(--text-1)' }}>{ext.name}</td>
                  <td>
                    <span className={`mos-status ${ext.is_active ? 'is-ok' : 'is-err'}`}>
                      <span className="mos-status-dot" />
                      {ext.is_active ? 'enabled' : 'disabled'}
                    </span>
                  </td>
                  <td style={{ textAlign: 'right' }}>
                    <div style={{ display: 'inline-flex', gap: '6px', alignItems: 'center' }}>
                      <button
                        type="button"
                        onClick={() => onToggle(ext.id)}
                        disabled={actionLoading === `ext-toggle-${ext.id}`}
                        className={`mos-btn mos-btn-sm ${ext.is_active ? 'mos-btn-danger' : 'mos-btn-secondary'}`}
                      >
                        <Power size={12} /> {ext.is_active ? 'Disable' : 'Enable'}
                      </button>
                      <button
                        type="button"
                        onClick={() => onDelete(ext.id, ext.name)}
                        title="Delete extension"
                        aria-label={`Delete extension ${ext.name}`}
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
