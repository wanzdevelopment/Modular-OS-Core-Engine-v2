import React, { useEffect, useState } from 'react';
import { CoreAuth } from '@modular-os/bridge';
import { Loader2, Lock, Mail, ShieldCheck, X } from 'lucide-react';
import { api } from '../../../frontend-shell/src/api/apiClient';

/**
 * GlobalLoginModal: CAMS centralized login modal (no hardcoded defaults, strict origin check).
 */
export function GlobalLoginModal() {
  const [isOpen, setIsOpen] = useState(false);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState('');

  useEffect(() => {
    const handleOpenModal = () => {
      setErrorMessage('');
      setIsOpen(true);
    };

    const handlePostMessage = (event) => {
      if (event.origin !== window.location.origin) return;
      if (event.data?.type === 'MODULAR_OS_REQUIRE_LOGIN') {
        handleOpenModal();
      }
    };

    const handleKey = (e) => {
      if (e.key === 'Escape') setIsOpen(false);
    };

    window.addEventListener('MODULAR_OS_REQUIRE_LOGIN', handleOpenModal);
    window.addEventListener('message', handlePostMessage);
    window.addEventListener('keydown', handleKey);

    return () => {
      window.removeEventListener('MODULAR_OS_REQUIRE_LOGIN', handleOpenModal);
      window.removeEventListener('message', handlePostMessage);
      window.removeEventListener('keydown', handleKey);
    };
  }, []);

  const handleLoginSubmit = async (e) => {
    e.preventDefault();
    setIsLoading(true);
    setErrorMessage('');

    try {
      const data = await api.post('/extensions/cams/login', { email, password });
      if (!data.success) {
        throw new Error(data.message || 'Đăng nhập thất bại.');
      }
      CoreAuth.setToken(data.token);
      setPassword('');
      setIsOpen(false);
    } catch (err) {
      setErrorMessage(err.message);
    } finally {
      setIsLoading(false);
    }
  };

  if (!isOpen) return null;

  return (
    <div className="mos-modal-overlay" role="dialog" aria-modal="true" onClick={(e) => e.target === e.currentTarget && setIsOpen(false)}>
      <div className="mos-modal" style={{ maxWidth: '430px' }}>
        <button onClick={() => setIsOpen(false)} className="mos-modal-close" aria-label="Đóng">
          <X size={18} />
        </button>

        <div style={{ textAlign: 'center', marginBottom: '1.65rem' }}>
          <div className="mos-stat-icon" style={{ margin: '0 auto 0.8rem', width: '52px', height: '52px', borderRadius: '14px', background: 'var(--accent-soft)', color: '#a5b4fc' }}>
            <ShieldCheck size={28} />
          </div>
          <h2 style={{ fontSize: '1.35rem', fontWeight: 800, color: '#f8fafc', margin: 0 }}>
            Định Danh Lõi CAMS
          </h2>
          <p style={{ color: 'var(--text-muted)', fontSize: '0.84rem', margin: '0.35rem 0 0' }}>
            Đăng nhập một lần cho toàn hệ sinh thái Modular-OS v2
          </p>
        </div>

        {errorMessage && (
          <div style={{
            background: 'var(--danger-soft)',
            border: '1px solid rgba(239, 68, 68, 0.3)',
            color: '#fca5a5',
            padding: '0.68rem 0.95rem',
            borderRadius: '8px',
            fontSize: '0.82rem',
            marginBottom: '1rem',
          }}>
            {errorMessage}
          </div>
        )}

        <form onSubmit={handleLoginSubmit} style={{ display: 'flex', flexDirection: 'column', gap: '0.95rem' }}>
          <div>
            <label className="mos-label">Email</label>
            <div style={{ position: 'relative' }}>
              <Mail size={15} className="mos-search-icon" />
              <input
                type="email"
                required
                autoComplete="username"
                placeholder="you@example.com"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="mos-input mos-input-icon"
              />
            </div>
          </div>

          <div>
            <label className="mos-label">Mật khẩu</label>
            <div style={{ position: 'relative' }}>
              <Lock size={15} className="mos-search-icon" />
              <input
                type="password"
                required
                autoComplete="current-password"
                placeholder="••••••••"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="mos-input mos-input-icon"
              />
            </div>
          </div>

          <button type="submit" disabled={isLoading} className="mos-btn mos-btn-primary mos-btn-lg" style={{ width: '100%', marginTop: '0.4rem' }}>
            {isLoading ? <Loader2 size={18} className="animate-spin" /> : 'Xác Thực & Đăng Nhập'}
          </button>
        </form>
      </div>
    </div>
  );
}
