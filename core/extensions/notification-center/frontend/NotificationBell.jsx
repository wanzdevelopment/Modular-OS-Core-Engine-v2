import React, { useCallback, useEffect, useRef, useState } from 'react';
import { CoreAuth, CoreBridge } from '@modular-os/bridge';
import { Bell, CheckCheck } from 'lucide-react';
import { api } from '../../../frontend-shell/src/api/apiClient';

export function NotificationBell() {
  const [notifications, setNotifications] = useState([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [isOpen, setIsOpen] = useState(false);
  const dropdownRef = useRef(null);

  const loadNotifications = useCallback(() => {
    if (!CoreAuth.getUser()) {
      setNotifications([]);
      setUnreadCount(0);
      return;
    }
    api.get('/extensions/notifications').then((res) => {
      const list = Array.isArray(res?.notifications) ? res.notifications : [];
      setNotifications(list);
      setUnreadCount(typeof res?.unread_count === 'number' ? res.unread_count : list.filter((n) => !n.read_at).length);
    }).catch(() => {});
  }, []);

  useEffect(() => {
    const handleClickOutside = (e) => {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target)) {
        setIsOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  useEffect(() => {
    loadNotifications();
    window.addEventListener('MODULAR_OS_AUTH_CHANGED', loadNotifications);
    return () => window.removeEventListener('MODULAR_OS_AUTH_CHANGED', loadNotifications);
  }, [loadNotifications]);

  useEffect(() => {
    const pushTransient = (title, message, tag) => {
      setNotifications((prev) => [{
        id: `live-${Date.now()}-${Math.random()}`,
        title,
        message,
        time: new Date().toLocaleTimeString(),
        tag,
        read_at: null,
        transient: true,
      }, ...prev.slice(0, 29)]);
      setUnreadCount((c) => c + 1);
    };

    const unsubStarter = CoreBridge.on('STARTER_MESSAGE_SENT', (p) =>
      pushTransient(p.sender || 'starter-emitter', p.message || '', 'EVENT')
    );
    const unsubProfile = CoreBridge.on('USER_PROFILE_UPDATED', (p) =>
      pushTransient('profile.updated', p.display_name || p.email || '', 'CAMS')
    );
    const unsubGeneral = CoreBridge.on('NOTIFICATION_SENT', () => loadNotifications());

    return () => {
      unsubStarter();
      unsubProfile();
      unsubGeneral();
    };
  }, [loadNotifications]);

  const handleMarkRead = async (item) => {
    if (item.read_at) return;
    if (item.transient) {
      setNotifications((prev) => prev.map((n) => (n.id === item.id ? { ...n, read_at: new Date().toISOString() } : n)));
      setUnreadCount((c) => Math.max(0, c - 1));
      return;
    }
    try {
      const res = await api.post(`/extensions/notifications/${item.id}/read`);
      setNotifications((prev) => prev.map((n) => (n.id === item.id ? { ...n, read_at: res?.read_at || new Date().toISOString() } : n)));
      setUnreadCount((c) => Math.max(0, c - 1));
    } catch {
      // Keep UI unchanged on failure
    }
  };

  const handleMarkAllRead = async () => {
    try {
      await api.post('/extensions/notifications/read-all');
      const now = new Date().toISOString();
      setNotifications((prev) => prev.map((n) => (n.read_at ? n : { ...n, read_at: now })));
      setUnreadCount(0);
    } catch {
      // Ignore if unauthenticated
    }
  };

  return (
    <div ref={dropdownRef} style={{ position: 'relative' }}>
      <button
        type="button"
        onClick={() => setIsOpen((o) => !o)}
        aria-label="Notifications"
        className="mos-btn mos-btn-ghost mos-btn-icon"
        style={{ position: 'relative', borderColor: isOpen ? 'var(--border-2)' : 'transparent' }}
      >
        <Bell size={15} />
        {unreadCount > 0 && (
          <span className="mos-unread-count">{unreadCount > 9 ? '9+' : unreadCount}</span>
        )}
      </button>

      {isOpen && (
        <div className="mos-popover">
          <div className="mos-panel-head">
            <span className="mos-panel-title" style={{ fontSize: '12px' }}>
              Activity <span className="mos-tab-count">{unreadCount}</span>
            </span>
            <button type="button" onClick={handleMarkAllRead} disabled={unreadCount === 0} className="mos-btn mos-btn-ghost mos-btn-sm">
              <CheckCheck size={12} /> Mark all read
            </button>
          </div>

          <div style={{ maxHeight: '320px', overflowY: 'auto' }}>
            {notifications.length === 0 ? (
              <div style={{ padding: '24px 14px', textAlign: 'center', color: 'var(--text-2)', fontSize: '12px' }}>
                No notifications received.
              </div>
            ) : (
              notifications.map((n) => {
                const unread = !n.read_at;
                const ts = n.time || (n.timestamp ? new Date(n.timestamp).toLocaleTimeString() : '');
                return (
                  <button
                    key={n.id}
                    type="button"
                    onClick={() => handleMarkRead(n)}
                    style={{
                      display: 'block',
                      width: '100%',
                      textAlign: 'left',
                      background: unread ? 'var(--bg-2)' : 'transparent',
                      border: 0,
                      borderBottom: '1px solid var(--border)',
                      padding: '10px 14px',
                      cursor: unread ? 'pointer' : 'default',
                    }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px', marginBottom: '3px' }}>
                      <div style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', minWidth: 0 }}>
                        {unread && <span style={{ width: '6px', height: '6px', borderRadius: '50%', background: 'var(--accent)', flexShrink: 0 }} />}
                        <span className="mos-tag">{n.tag || n.type || 'SYS'}</span>
                        <span style={{ fontSize: '12px', fontWeight: 600, color: 'var(--text-0)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                          {n.title}
                        </span>
                      </div>
                      <span className="mos-mono" style={{ fontSize: '10.5px', color: 'var(--text-2)', flexShrink: 0 }}>
                        {ts}
                      </span>
                    </div>
                    <p style={{ margin: 0, fontSize: '12px', color: 'var(--text-1)', lineHeight: 1.45, wordBreak: 'break-word' }}>
                      {n.message}
                    </p>
                  </button>
                );
              })
            )}
          </div>
        </div>
      )}
    </div>
  );
}
