import React from 'react';
import { Edit, Plus, Trash2 } from 'lucide-react';

const ROLE_TAG = {
  super_admin: 'mos-tag-accent',
  admin: 'mos-tag-warn',
  user: '',
};

export function UsersTab({ users, currentUserId, actionLoading, onAdd, onEdit, onDelete }) {
  return (
    <div>
      <div className="mos-toolbar">
        <span style={{ fontSize: '12.5px', color: 'var(--text-1)' }}>
          Manage CAMS user accounts, global roles, and account status.
        </span>
        <button type="button" onClick={onAdd} className="mos-btn mos-btn-primary">
          <Plus size={14} /> Add User
        </button>
      </div>

      <div className="mos-table-wrap">
        <table className="mos-table">
          <thead>
            <tr>
              <th>User</th>
              <th>Role</th>
              <th>Status</th>
              <th>Last Login</th>
              <th style={{ textAlign: 'right' }}>Actions</th>
            </tr>
          </thead>
          <tbody>
            {users.length === 0 ? (
              <tr>
                <td colSpan="5" style={{ padding: '28px', textAlign: 'center', color: 'var(--text-2)' }}>
                  No users found.
                </td>
              </tr>
            ) : (
              users.map((u) => {
                const isSelf = String(u.id) === String(currentUserId);
                return (
                  <tr key={u.id}>
                    <td>
                      <div style={{ fontWeight: 600, color: 'var(--text-0)' }}>
                        {u.display_name} {isSelf && <span className="mos-tag" style={{ marginLeft: '6px' }}>you</span>}
                      </div>
                      <code style={{ fontSize: '11.5px', color: 'var(--text-1)' }}>{u.email}</code>
                    </td>
                    <td>
                      <span className={`mos-tag ${ROLE_TAG[u.global_role] || ''}`}>{u.global_role}</span>
                    </td>
                    <td>
                      <span className={`mos-status ${u.status === 'active' ? 'is-ok' : 'is-err'}`}>
                        <span className="mos-status-dot" />
                        {u.status}
                      </span>
                    </td>
                    <td>
                      <span className="mos-mono" style={{ fontSize: '11.5px', color: 'var(--text-2)' }}>
                        {u.last_login_at ? new Date(u.last_login_at).toLocaleString() : '—'}
                      </span>
                    </td>
                    <td style={{ textAlign: 'right' }}>
                      <div style={{ display: 'inline-flex', gap: '4px', alignItems: 'center' }}>
                        <button type="button" onClick={() => onEdit(u)} className="mos-btn mos-btn-secondary mos-btn-sm">
                          <Edit size={12} /> Edit
                        </button>
                        <button
                          type="button"
                          onClick={() => onDelete(u)}
                          disabled={isSelf || actionLoading === `user-del-${u.id}`}
                          aria-label={`Delete user ${u.email}`}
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
