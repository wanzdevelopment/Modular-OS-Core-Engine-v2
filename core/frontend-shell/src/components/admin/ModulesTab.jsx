import React from 'react';
import { Edit, Home, Key, Plus, Power, Trash2 } from 'lucide-react';
import { adminStyles as s, TYPE_BADGE_COLORS } from './adminStyles';

export function ModulesTab({
  modules,
  actionLoading,
  onAdd,
  onEdit,
  onOpenCredentials,
  onToggle,
  onSetHome,
  onUnsetHome,
  onDelete,
}) {
  return (
    <div>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1rem' }}>
        <h3 style={{ fontSize: '1.15rem', fontWeight: '700', color: '#f1f5f9', margin: 0 }}>
          Danh Bạ Vệ Tinh (Module Registry)
        </h3>
        <button onClick={onAdd} style={s.btnPrimary}>
          <Plus size={16} /> Thêm Module Mới
        </button>
      </div>

      <div style={s.card}>
        <table style={s.table}>
          <thead>
            <tr style={s.theadRow}>
              <th style={s.th}>ID / Tên Module</th>
              <th style={s.th}>Ngàm UI</th>
              <th style={s.th}>Remote Entry</th>
              <th style={s.th}>Bảo Mật</th>
              <th style={s.th}>Trang Chủ</th>
              <th style={s.th}>Trạng Thái</th>
              <th style={{ ...s.th, textAlign: 'right' }}>Hành Động</th>
            </tr>
          </thead>
          <tbody>
            {modules.length === 0 ? (
              <tr>
                <td colSpan="7" style={{ padding: '3rem', textAlign: 'center', color: '#64748b' }}>
                  Chưa có module nào trong danh bạ. Nhấn "Thêm Module Mới" để bắt đầu.
                </td>
              </tr>
            ) : (
              modules.map((m) => {
                const badge = TYPE_BADGE_COLORS[m.frontend_type] || TYPE_BADGE_COLORS.iframe;
                return (
                  <tr key={m.id} style={{ borderBottom: '1px solid rgba(255, 255, 255, 0.04)' }}>
                    <td style={s.td}>
                      <div style={{ fontWeight: '700', color: '#f1f5f9' }}>{m.name}</div>
                      <code style={{ fontSize: '0.75rem', color: '#818cf8' }}>{m.module_id}</code>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '0.35rem', marginTop: '0.3rem' }}>
                        <Key size={11} color="#10b981" />
                        <span style={{ fontSize: '0.7rem', color: '#94a3b8', fontFamily: 'monospace' }}>
                          Secret: {m.secret_key_preview || (m.has_secret ? '********' : 'N/A')}
                        </span>
                      </div>
                    </td>

                    <td style={s.td}>
                      <span style={{
                        padding: '0.2rem 0.6rem',
                        borderRadius: '6px',
                        fontSize: '0.75rem',
                        fontWeight: '700',
                        textTransform: 'uppercase',
                        background: badge.bg,
                        color: badge.fg,
                      }}>
                        {m.frontend_type}
                      </span>
                    </td>

                    <td style={{ ...s.td, maxWidth: '210px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      <span style={{ color: '#94a3b8', fontSize: '0.8rem', fontFamily: 'monospace' }}>
                        {m.remote_entry_url}
                      </span>
                    </td>

                    <td style={s.td}>
                      <span style={{ color: m.requires_auth ? '#f43f5e' : '#64748b', fontSize: '0.75rem', fontWeight: '700' }}>
                        {m.requires_auth ? 'CAMS JWT' : 'Công khai'}
                      </span>
                    </td>

                    <td style={s.td}>
                      {m.is_default_home ? (
                        <button
                          onClick={() => onUnsetHome(m.id)}
                          disabled={actionLoading === `mod-unhome-${m.id}`}
                          style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '0.3rem',
                            color: '#10b981',
                            fontSize: '0.75rem',
                            fontWeight: '700',
                            background: 'rgba(16, 185, 129, 0.15)',
                            border: '1px solid rgba(16, 185, 129, 0.3)',
                            padding: '0.3rem 0.7rem',
                            borderRadius: '999px',
                            cursor: 'pointer',
                          }}
                        >
                          <Home size={12} /> Trang Chủ (Hủy)
                        </button>
                      ) : (
                        <button
                          onClick={() => onSetHome(m.id)}
                          disabled={!m.is_active || actionLoading === `mod-home-${m.id}`}
                          style={{
                            background: 'transparent',
                            border: '1px dashed rgba(255, 255, 255, 0.2)',
                            color: '#94a3b8',
                            padding: '0.3rem 0.65rem',
                            borderRadius: '6px',
                            fontSize: '0.75rem',
                            cursor: m.is_active ? 'pointer' : 'not-allowed',
                            opacity: m.is_active ? 1 : 0.4,
                          }}
                        >
                          Set làm Home
                        </button>
                      )}
                    </td>

                    <td style={s.td}>
                      <span style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '0.4rem',
                        fontSize: '0.8rem',
                        fontWeight: '700',
                        color: m.is_active ? '#34d399' : '#f87171',
                      }}>
                        <span style={{
                          width: '8px',
                          height: '8px',
                          borderRadius: '50%',
                          background: m.is_active ? '#10b981' : '#ef4444',
                        }} />
                        {m.is_active ? 'Hoạt Động' : 'Đã Tắt'}
                      </span>
                    </td>

                    <td style={{ ...s.td, textAlign: 'right' }}>
                      <div style={{ display: 'inline-flex', gap: '0.45rem', alignItems: 'center' }}>
                        <button
                          onClick={() => onOpenCredentials(m)}
                          title="Xem thông tin định danh & Secret Key HMAC"
                          style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '0.3rem',
                            padding: '0.4rem 0.65rem',
                            borderRadius: '6px',
                            border: '1px solid rgba(16, 185, 129, 0.3)',
                            fontSize: '0.78rem',
                            fontWeight: '700',
                            cursor: 'pointer',
                            background: 'rgba(16, 185, 129, 0.12)',
                            color: '#6ee7b7',
                          }}
                        >
                          <Key size={13} /> Khóa HMAC
                        </button>

                        <button
                          onClick={() => onEdit(m)}
                          title="Chỉnh sửa cấu hình module"
                          style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '0.3rem',
                            padding: '0.4rem 0.65rem',
                            borderRadius: '6px',
                            border: '1px solid rgba(99, 102, 241, 0.3)',
                            fontSize: '0.78rem',
                            fontWeight: '700',
                            cursor: 'pointer',
                            background: 'rgba(99, 102, 241, 0.12)',
                            color: '#a5b4fc',
                          }}
                        >
                          <Edit size={13} /> Sửa
                        </button>

                        <button
                          onClick={() => onToggle(m.id)}
                          disabled={actionLoading === `mod-toggle-${m.id}`}
                          style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '0.35rem',
                            padding: '0.4rem 0.75rem',
                            borderRadius: '6px',
                            border: 'none',
                            fontSize: '0.78rem',
                            fontWeight: '700',
                            cursor: 'pointer',
                            background: m.is_active ? 'rgba(239, 68, 68, 0.15)' : 'rgba(16, 185, 129, 0.15)',
                            color: m.is_active ? '#f87171' : '#34d399',
                          }}
                        >
                          <Power size={13} />
                          {m.is_active ? 'Tắt' : 'Bật'}
                        </button>

                        <button
                          onClick={() => onDelete(m.id, m.name)}
                          disabled={actionLoading === `mod-del-${m.id}`}
                          title="Xóa module"
                          style={s.btnGhost}
                        >
                          <Trash2 size={14} />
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
