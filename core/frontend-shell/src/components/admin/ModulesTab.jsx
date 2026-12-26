import React from 'react';
import { Edit, Home, Key, Plus, Power, Trash2 } from 'lucide-react';
import { TYPE_BADGE_CLASS } from './adminStyles';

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
      <div className="mos-toolbar">
        <h3 style={{ fontSize: '1.1rem', fontWeight: 700, color: '#f1f5f9', margin: 0 }}>
          Danh Bạ Module Vệ Tinh
        </h3>
        <button onClick={onAdd} className="mos-btn mos-btn-primary">
          <Plus size={15} /> Thêm Module Mới
        </button>
      </div>

      <div className="mos-table-wrap">
        <table className="mos-table">
          <thead>
            <tr>
              <th>ID / Tên Module</th>
              <th>Ngàm UI</th>
              <th>Remote Entry</th>
              <th>Bảo Mật</th>
              <th>Trang Chủ</th>
              <th>Trạng Thái</th>
              <th style={{ textAlign: 'right' }}>Hành Động</th>
            </tr>
          </thead>
          <tbody>
            {modules.length === 0 ? (
              <tr>
                <td colSpan="7" style={{ padding: '3rem', textAlign: 'center', color: 'var(--text-dim)' }}>
                  Chưa có module nào trong danh bạ. Nhấn "Thêm Module Mới" để bắt đầu.
                </td>
              </tr>
            ) : (
              modules.map((m) => (
                <tr key={m.id}>
                  <td>
                    <div style={{ fontWeight: 700, color: '#f8fafc' }}>{m.name}</div>
                    <code style={{ fontSize: '0.74rem', color: '#a5b4fc' }}>{m.module_id}</code>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.35rem', marginTop: '0.28rem' }}>
                      <Key size={11} color="#10b981" />
                      <span className="mos-mono" style={{ fontSize: '0.7rem', color: 'var(--text-muted)' }}>
                        {m.secret_key_preview || (m.has_secret ? '********' : 'Chưa có')}
                      </span>
                    </div>
                  </td>

                  <td>
                    <span className={`mos-badge ${TYPE_BADGE_CLASS[m.frontend_type] || 'mos-badge-iframe'}`}>
                      {m.frontend_type}
                    </span>
                  </td>

                  <td style={{ maxWidth: '210px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    <code style={{ color: 'var(--text-muted)', fontSize: '0.76rem' }}>{m.remote_entry_url}</code>
                  </td>

                  <td>
                    <span className={`mos-badge ${m.requires_auth ? 'mos-badge-danger' : 'mos-badge-muted'}`}>
                      {m.requires_auth ? 'CAMS JWT' : 'Công khai'}
                    </span>
                  </td>

                  <td>
                    {m.is_default_home ? (
                      <button
                        onClick={() => onUnsetHome(m.id)}
                        disabled={actionLoading === `mod-unhome-${m.id}`}
                        className="mos-btn mos-btn-success mos-btn-sm"
                        style={{ borderRadius: '999px' }}
                      >
                        <Home size={12} /> Đang là Home
                      </button>
                    ) : (
                      <button
                        onClick={() => onSetHome(m.id)}
                        disabled={!m.is_active || actionLoading === `mod-home-${m.id}`}
                        className="mos-btn mos-btn-secondary mos-btn-sm"
                        style={{ borderStyle: 'dashed' }}
                      >
                        Đặt Home
                      </button>
                    )}
                  </td>

                  <td>
                    <span style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '0.4rem',
                      fontSize: '0.8rem',
                      fontWeight: 700,
                      color: m.is_active ? '#6ee7b7' : '#fca5a5',
                    }}>
                      <span className="mos-dot" />
                      {m.is_active ? 'Hoạt Động' : 'Đã Tắt'}
                    </span>
                  </td>

                  <td style={{ textAlign: 'right' }}>
                    <div style={{ display: 'inline-flex', gap: '0.4rem', alignItems: 'center' }}>
                      <button onClick={() => onOpenCredentials(m)} title="Khóa HMAC" className="mos-btn mos-btn-success mos-btn-sm">
                        <Key size={13} /> HMAC
                      </button>
                      <button onClick={() => onEdit(m)} title="Chỉnh sửa" className="mos-btn mos-btn-accent-soft mos-btn-sm">
                        <Edit size={13} /> Sửa
                      </button>
                      <button
                        onClick={() => onToggle(m.id)}
                        disabled={actionLoading === `mod-toggle-${m.id}`}
                        className={`mos-btn mos-btn-sm ${m.is_active ? 'mos-btn-danger' : 'mos-btn-success'}`}
                      >
                        <Power size={13} /> {m.is_active ? 'Tắt' : 'Bật'}
                      </button>
                      <button
                        onClick={() => onDelete(m.id, m.name)}
                        disabled={actionLoading === `mod-del-${m.id}`}
                        title="Xóa module"
                        aria-label={`Xóa module ${m.name}`}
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
