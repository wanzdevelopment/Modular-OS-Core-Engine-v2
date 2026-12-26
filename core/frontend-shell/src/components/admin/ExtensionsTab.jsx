import React from 'react';
import { Plus, Power, Trash2 } from 'lucide-react';
import { adminStyles as s } from './adminStyles';

export function ExtensionsTab({ extensions, actionLoading, onAdd, onToggle, onDelete }) {
  return (
    <div>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1rem' }}>
        <h3 style={{ fontSize: '1.15rem', fontWeight: '700', color: '#f1f5f9', margin: 0 }}>
          Danh Bạ Tiện Ích Lõi (Core Extensions)
        </h3>
        <button onClick={onAdd} style={s.btnPrimary}>
          <Plus size={16} /> Đăng Ký Tiện Ích Mới
        </button>
      </div>

      <div style={s.card}>
        <table style={s.table}>
          <thead>
            <tr style={s.theadRow}>
              <th style={s.th}>Định Danh Identifier</th>
              <th style={s.th}>Tên Tiện Ích</th>
              <th style={s.th}>Trạng Thái</th>
              <th style={{ ...s.th, textAlign: 'right' }}>Hành Động</th>
            </tr>
          </thead>
          <tbody>
            {extensions.length === 0 ? (
              <tr>
                <td colSpan="4" style={{ padding: '3rem', textAlign: 'center', color: '#64748b' }}>
                  Chưa có extension nào được ghi nhận trong Core Database.
                </td>
              </tr>
            ) : (
              extensions.map((ext) => (
                <tr key={ext.id} style={{ borderBottom: '1px solid rgba(255, 255, 255, 0.04)' }}>
                  <td style={s.td}>
                    <code style={{ fontSize: '0.85rem', color: '#818cf8', fontWeight: '700' }}>{ext.identifier}</code>
                  </td>
                  <td style={{ ...s.td, fontWeight: '600', color: '#f1f5f9' }}>{ext.name}</td>
                  <td style={s.td}>
                    <span style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '0.4rem',
                      fontSize: '0.8rem',
                      fontWeight: '700',
                      color: ext.is_active ? '#34d399' : '#f87171',
                    }}>
                      <span style={{
                        width: '8px',
                        height: '8px',
                        borderRadius: '50%',
                        background: ext.is_active ? '#10b981' : '#ef4444',
                      }} />
                      {ext.is_active ? 'Đang Bật' : 'Đã Tắt'}
                    </span>
                  </td>
                  <td style={{ ...s.td, textAlign: 'right' }}>
                    <div style={{ display: 'inline-flex', gap: '0.5rem' }}>
                      <button
                        onClick={() => onToggle(ext.id)}
                        disabled={actionLoading === `ext-toggle-${ext.id}`}
                        style={{
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: '0.35rem',
                          padding: '0.4rem 0.8rem',
                          borderRadius: '6px',
                          border: 'none',
                          fontSize: '0.8rem',
                          fontWeight: '700',
                          cursor: 'pointer',
                          background: ext.is_active ? 'rgba(239, 68, 68, 0.15)' : 'rgba(16, 185, 129, 0.15)',
                          color: ext.is_active ? '#f87171' : '#34d399',
                        }}
                      >
                        <Power size={13} />
                        {ext.is_active ? 'Vô Hiệu Hóa' : 'Kích Hoạt'}
                      </button>
                      <button onClick={() => onDelete(ext.id, ext.name)} title="Xóa extension" style={s.btnGhost}>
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
