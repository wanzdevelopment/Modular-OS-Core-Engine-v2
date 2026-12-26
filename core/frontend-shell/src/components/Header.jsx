import React, { useEffect, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { CoreAuth } from '@modular-os/bridge';
import { Box, ExternalLink, LayoutGrid, LogIn, LogOut, Sliders } from 'lucide-react';
import { api } from '../api/apiClient';
import { ExtensionSlot } from '../core/ExtensionSlot';

export function Header() {
  const [currentUser, setCurrentUser] = useState(CoreAuth.getUser());
  const location = useLocation();

  useEffect(() => {
    const handleAuthChange = () => setCurrentUser(CoreAuth.getUser());
    window.addEventListener('MODULAR_OS_AUTH_CHANGED', handleAuthChange);
    return () => window.removeEventListener('MODULAR_OS_AUTH_CHANGED', handleAuthChange);
  }, []);

  const handleLogout = async () => {
    try {
      await api.post('/extensions/cams/logout');
    } catch {
      // Ignore network/already-expired errors during logout
    } finally {
      CoreAuth.clearToken();
    }
  };

  const isHubActive = location.pathname === '/admin/hub' || location.pathname === '/portal';
  const isRegistryActive = location.pathname === '/admin/registry' || location.pathname === '/admin' || location.pathname === '/core-admin';

  return (
    <header className="mos-header">
      <div className="mos-header-inner">
        <div style={{ display: 'flex', alignItems: 'center', gap: '1.5rem', flexWrap: 'wrap' }}>
          <Link to="/admin/hub" className="mos-brand" title="Về Cổng Tổng Admin">
            <div className="mos-brand-mark">
              <Box size={18} color="#ffffff" />
            </div>
            <span className="mos-brand-text">
              Modular<span style={{ color: '#818cf8' }}>OS</span>
            </span>
            <span className="mos-version-pill">v2</span>
          </Link>

          <nav className="mos-nav" aria-label="Điều hướng chính">
            <Link to="/admin/hub" className={`mos-nav-link ${isHubActive ? 'is-active' : ''}`}>
              <LayoutGrid size={15} /> Portal Hub
            </Link>
            <Link to="/admin/registry" className={`mos-nav-link ${isRegistryActive ? 'is-active' : ''}`}>
              <Sliders size={15} /> Core Registry
            </Link>
            <Link to="/" className="mos-nav-link" title="Xem Trang Chủ Công Khai (/)">
              <ExternalLink size={14} /> Trang Chủ
            </Link>
          </nav>
        </div>

        <div className="mos-header-right">
          <span
            className={`mos-sse-pill ${currentUser ? 'is-live' : ''}`}
            title={currentUser ? 'Luồng sự kiện SSE đã xác thực' : 'Đăng nhập để kết nối SSE'}
          >
            <span className={`mos-dot ${currentUser ? 'animate-pulse' : ''}`} />
            {currentUser ? 'SSE LIVE' : 'GUEST'}
          </span>

          <ExtensionSlot slot="header-right" />

          {currentUser ? (
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
              <div className="mos-user-chip">
                <img
                  src={currentUser.avatar || 'https://api.dicebear.com/7.x/bottts/svg?seed=User'}
                  alt={currentUser.displayName}
                />
                <div style={{ display: 'flex', flexDirection: 'column', lineHeight: 1.15 }}>
                  <span style={{ fontSize: '0.78rem', fontWeight: 700, color: '#f1f5f9' }}>
                    {currentUser.displayName}
                  </span>
                  <span style={{ fontSize: '0.62rem', color: '#a5b4fc', textTransform: 'uppercase', fontWeight: 700 }}>
                    {currentUser.globalRole}
                  </span>
                </div>
              </div>

              <button onClick={handleLogout} title="Đăng xuất" aria-label="Đăng xuất" className="mos-btn mos-btn-danger mos-btn-sm" style={{ padding: '0.45rem' }}>
                <LogOut size={15} />
              </button>
            </div>
          ) : (
            <button onClick={() => CoreAuth.requireLogin()} className="mos-btn mos-btn-primary">
              <LogIn size={15} /> Đăng Nhập
            </button>
          )}
        </div>
      </div>
    </header>
  );
}
