import React from 'react';
import { Plus, Power, Trash2 } from 'lucide-react';

export function ExtensionsTab({ extensions, actionLoading, onAdd, onToggle, onDelete }) {
  return (
    <div>
      <div className="mos-toolbar">
        <h3 style={{ fontSize: '1.1rem', fontWeight: 700, color: '#f1f5f9', margin: 0 }}>
          Danh Bạ Tiện Ích Lõi (Core Extensions)
        </h3>
        <button onClick={onAdd} className="mos-btn mos-btn-primary">
          <Plus size={15} /> Đăng Ký Tiện Ích Mới
        </button>
      </div>

      <div className="mos-table-wrap">
        <table className="mos-table" style={{ minWidth: '580px' }}>
          <thead>
            <tr>
              <th>Identifier</th>
              <th>Tên Tiện Ích</th>
              <th>Trạng Thái</th>
              <th style={{ textAlign: 'right' }}>Hành Động</th>
            </tr>
          </thead>
          <tbody>
            {extensions.length === 0 ? (
              <tr>
                <td colSpan="4" style={{ padding: '3rem', textAlign: 'center', color: 'var(--text-dim)' }}>
                  Chưa có extension nào trong Core Database.
                </td>
              </tr>
            ) : (
              extensions.map((ext) => (
                <tr key={ext.id}>
                  <td>
                    <code style={{ fontSize: '0.84rem', color: '#a5b4fc', fontWeight: 700 }}>{ext.identifier}</code>
                  </td>
                  <td style={{ fontWeight: 600, color: '#f8fafc' }}>{ext.name}</td>
                  <td>
                    <span style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '0.4rem',
                      fontSize: '0.8rem',
                      fontWeight: 700,
                      color: ext.is_active ? '#6ee7b7' : '#fca5a5',
                    }}>
                      <span className="mos-dot" />
                      {ext.is_active ? 'Đang Bật' : 'Đã Tắt'}
                    </span>
                  </td>
                  <td style={{ textAlign: 'right' }}>
                    <div style={{ display: 'inline-flex', gap: '0.45rem' }}>
                      <button
                        onClick={() => onToggle(ext.id)}
                        disabled={actionLoading === `ext-toggle-${ext.id}`}
                        className={`mos-btn mos-btn-sm ${ext.is_active ? 'mos-btn-danger' : 'mos-btn-success'}`}
                      >
                        <Power size={13} /> {ext.is_active ? 'Vô Hiệu Hóa' : 'Kích Hoạt'}
                      </button>
                      <button
                        onClick={() => onDelete(ext.id, ext.name)}
                        title="Xóa extension"
                        aria-label={`Xóa tiện ích ${ext.name}`}
                        className="mos-btn mos-btn-ghost mos-btn-sm"
                      >
                        <Trash2 size={14} />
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
