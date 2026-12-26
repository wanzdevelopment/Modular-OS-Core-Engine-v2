import React from 'react';
import { Plus, Power, Trash2 } from 'lucide-react';

export function ExtensionsTab({ extensions, actionLoading, onAdd, onToggle, onDelete }) {
  return (
    <div>
      <div className="mos-toolbar">
        <span style={{ fontSize: '12.5px', color: 'var(--text-1)' }}>
          Core and runtime extensions enforced dynamically via <code>ext.active</code> and shell slots.
        </span>
        <button type="button" onClick={onAdd} className="mos-btn mos-btn-primary">
          <Plus size={14} /> Register Extension
        </button>
      </div>

      <div className="mos-table-wrap">
        <table className="mos-table" style={{ minWidth: '680px' }}>
          <thead>
            <tr>
              <th>Identifier</th>
              <th>Name</th>
              <th>Slot</th>
              <th>Runtime Entry</th>
              <th>Status</th>
              <th style={{ textAlign: 'right' }}>Actions</th>
            </tr>
          </thead>
          <tbody>
            {extensions.length === 0 ? (
              <tr>
                <td colSpan="6" style={{ padding: '28px', textAlign: 'center', color: 'var(--text-2)' }}>
                  No extensions registered.
                </td>
              </tr>
            ) : (
              extensions.map((ext) => {
                const isProtected = ext.identifier === 'cams';
                return (
                  <tr key={ext.id}>
                    <td>
                      <code style={{ fontSize: '12.5px', color: 'var(--text-0)', fontWeight: 500 }}>{ext.identifier}</code>
                    </td>
                    <td style={{ color: 'var(--text-1)' }}>{ext.name}</td>
                    <td>
                      <span className="mos-tag">{ext.slot || '—'}</span>
                    </td>
                    <td>
                      <code style={{ fontSize: '11.5px', color: 'var(--text-2)' }}>{ext.entry_url || 'built-in'}</code>
                    </td>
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
                          disabled={isProtected || actionLoading === `ext-toggle-${ext.id}`}
                          title={isProtected ? 'Protected core extension' : undefined}
                          className={`mos-btn mos-btn-sm ${ext.is_active ? 'mos-btn-danger' : 'mos-btn-secondary'}`}
                        >
                          <Power size={12} /> {ext.is_active ? 'Disable' : 'Enable'}
                        </button>
                        <button
                          type="button"
                          onClick={() => onDelete(ext.id, ext.name)}
                          disabled={isProtected}
                          title={isProtected ? 'Protected core extension' : 'Delete extension'}
                          aria-label={`Delete extension ${ext.name}`}
                          className="mos-btn mos-btn-ghost mos-btn-icon"
                        >
                          <Trash2 size={13} />
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
