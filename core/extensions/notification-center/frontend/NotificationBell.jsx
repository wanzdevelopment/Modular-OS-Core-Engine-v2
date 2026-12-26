import React, { useEffect, useRef, useState } from 'react';
import { CoreAuth, CoreBridge } from '@modular-os/bridge';
import { Bell, CheckCheck, Radio, Sparkles, UserCheck } from 'lucide-react';
import { api } from '../../../frontend-shell/src/api/apiClient';

export function NotificationBell() {
  const [notifications, setNotifications] = useState([
    {
      id: 'init-1',
      title: 'Modular-OS v2 sẵn sàng',
      message: 'Microkernel & Redis Pub/Sub SSE đang hoạt động ổn định.',
      time: 'Hệ thống',
      type: 'info',
    },
  ]);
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
    const pushItem = (title, message, type) => {
      setNotifications((prev) => [{
        id: `${Date.now()}-${Math.random()}`,
        title,
        message,
        time: new Date().toLocaleTimeString(),
        type,
      }, ...prev.slice(0, 29)]);
      setUnreadCount((c) => c + 1);
    };

    const unsubStarter = CoreBridge.on('STARTER_MESSAGE_SENT', (p) =>
      pushItem(`Emitter • ${p.sender || 'module'}`, p.message || '', 'event')
    );
    const unsubProfile = CoreBridge.on('USER_PROFILE_UPDATED', (p) =>
      pushItem('Hồ sơ CAMS cập nhật', `${p.display_name || p.email} vừa cập nhật hồ sơ.`, 'profile')
    );
    const unsubGeneral = CoreBridge.on('NOTIFICATION_SENT', (p) =>
      pushItem(p.title || 'Thông báo hệ thống', p.message || '', p.type || 'info')
    );

    return () => {
      unsubStarter();
      unsubProfile();
      unsubGeneral();
    };
  }, []);

  const getIcon = (type) => {
    if (type === 'event') return <Radio size={15} style={{ color: '#34d399' }} />;
    if (type === 'profile') return <UserCheck size={15} style={{ color: '#7dd3fc' }} />;
    return <Sparkles size={15} style={{ color: '#a5b4fc' }} />;
  };

  return (
    <div ref={dropdownRef} style={{ position: 'relative' }}>
      <button
        onClick={() => { setIsOpen((o) => !o); if (!isOpen) setUnreadCount(0); }}
        aria-label="Thông báo"
        className="mos-btn mos-btn-secondary mos-btn-sm"
        style={{ position: 'relative', padding: '0.48rem' }}
      >
        <Bell size={16} />
        {unreadCount > 0 && (
          <span style={{
            position: 'absolute',
            top: '-5px',
            right: '-5px',
            background: '#ef4444',
            color: '#fff',
            fontSize: '0.62rem',
            fontWeight: 800,
            borderRadius: '999px',
            minWidth: '17px',
            height: '17px',
            display: 'grid',
            placeItems: 'center',
            padding: '0 4px',
            boxShadow: '0 0 12px rgba(239, 68, 68, 0.75)',
          }}>
            {unreadCount > 9 ? '9+' : unreadCount}
          </span>
        )}
      </button>

      {isOpen && (
        <div className="mos-popover">
          <div style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            padding: '0.9rem 1.1rem',
            borderBottom: '1px solid var(--border)',
            background: 'rgba(2, 6, 23, 0.45)',
          }}>
            <strong style={{ fontSize: '0.86rem', color: '#f8fafc' }}>
              Thông báo ({notifications.length})
            </strong>
            <button onClick={() => setNotifications([])} className="mos-btn mos-btn-ghost mos-btn-sm">
              <CheckCheck size={13} /> Xóa hết
            </button>
          </div>

          <div style={{ maxHeight: '340px', overflowY: 'auto' }}>
            {notifications.length === 0 ? (
              <div style={{ padding: '2rem', textAlign: 'center', color: 'var(--text-dim)', fontSize: '0.84rem' }}>
                Không có thông báo mới.
              </div>
            ) : (
              notifications.map((n) => (
                <div key={n.id} style={{
                  padding: '0.85rem 1.1rem',
                  borderBottom: '1px solid rgba(148, 163, 184, 0.08)',
                  display: 'flex',
                  gap: '0.7rem',
                  alignItems: 'flex-start',
                }}>
                  <div style={{ padding: '7px', borderRadius: '8px', background: 'rgba(255,255,255,0.05)', flexShrink: 0 }}>
                    {getIcon(n.type)}
                  </div>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', gap: '0.5rem', alignItems: 'center' }}>
                      <span style={{ fontSize: '0.8rem', fontWeight: 700, color: '#f1f5f9' }}>{n.title}</span>
                      <span style={{ fontSize: '0.66rem', color: 'var(--text-dim)', flexShrink: 0 }}>{n.time}</span>
                    </div>
                    <p style={{ margin: '0.2rem 0 0', fontSize: '0.77rem', color: 'var(--text-muted)', lineHeight: 1.45, wordBreak: 'break-word' }}>
                      {n.message}
                    </p>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
}
