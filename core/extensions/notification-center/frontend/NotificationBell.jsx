import React, { useEffect, useRef, useState } from 'react';
import { CoreAuth, CoreBridge } from '@modular-os/bridge';
import { Bell } from 'lucide-react';
import { api } from '../../../frontend-shell/src/api/apiClient';

export function NotificationBell() {
  const [notifications, setNotifications] = useState([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [isOpen, setIsOpen] = useState(false);
  const dropdownRef = useRef(null);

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
    if (!CoreAuth.getUser()) return;
    api.get('/extensions/notifications').then((res) => {
      if (res?.notifications?.length) {
        setNotifications(res.notifications);
        setUnreadCount(res.notifications.length);
      }
    }).catch(() => {});
  }, []);

  useEffect(() => {
    const pushItem = (title, message, tag) => {
      setNotifications((prev) => [{
        id: `${Date.now()}-${Math.random()}`,
        title,
        message,
        time: new Date().toLocaleTimeString(),
        tag,
      }, ...prev.slice(0, 29)]);
      setUnreadCount((c) => c + 1);
    };

    const unsubStarter = CoreBridge.on('STARTER_MESSAGE_SENT', (p) =>
      pushItem(p.sender || 'starter-emitter', p.message || '', 'EVENT')
    );
    const unsubProfile = CoreBridge.on('USER_PROFILE_UPDATED', (p) =>
      pushItem('profile.updated', p.display_name || p.email || '', 'CAMS')
    );
    const unsubGeneral = CoreBridge.on('NOTIFICATION_SENT', (p) =>
      pushItem(p.title || 'system', p.message || '', 'SYS')
    );

    return () => {
      unsubStarter();
      unsubProfile();
      unsubGeneral();
    };
  }, []);

  return (
    <div ref={dropdownRef} style={{ position: 'relative' }}>
      <button
        type="button"
        onClick={() => { setIsOpen((o) => !o); if (!isOpen) setUnreadCount(0); }}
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
              Activity <span className="mos-tab-count">{notifications.length}</span>
            </span>
            <button type="button" onClick={() => setNotifications([])} className="mos-btn mos-btn-ghost mos-btn-sm">
              Clear
            </button>
          </div>

          <div style={{ maxHeight: '320px', overflowY: 'auto' }}>
            {notifications.length === 0 ? (
              <div style={{ padding: '24px 14px', textAlign: 'center', color: 'var(--text-2)', fontSize: '12px' }}>
                No notifications received.
              </div>
            ) : (
              notifications.map((n) => (
                <div key={n.id} style={{ padding: '10px 14px', borderBottom: '1px solid var(--border)' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px', marginBottom: '3px' }}>
                    <div style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', minWidth: 0 }}>
                      <span className="mos-tag">{n.tag || n.type || 'SYS'}</span>
                      <span style={{ fontSize: '12px', fontWeight: 600, color: 'var(--text-0)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {n.title}
                      </span>
                    </div>
                    <span className="mos-mono" style={{ fontSize: '10.5px', color: 'var(--text-2)', flexShrink: 0 }}>
                      {n.time}
                    </span>
                  </div>
                  <p style={{ margin: 0, fontSize: '12px', color: 'var(--text-1)', lineHeight: 1.45, wordBreak: 'break-word' }}>
                    {n.message}
                  </p>
                </div>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
}
