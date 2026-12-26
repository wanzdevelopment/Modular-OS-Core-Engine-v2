import React, { useEffect, useState } from 'react';
import { CoreAuth } from '@modular-os/bridge';
import { Loader2, X } from 'lucide-react';
import { api } from '../../../frontend-shell/src/api/apiClient';

/**
 * GlobalLoginModal: CAMS centralized authentication dialog (strict origin check, empty defaults).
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
        throw new Error(data.message || 'Authentication failed.');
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
      <form className="mos-modal" style={{ maxWidth: '400px' }} onSubmit={handleLoginSubmit}>
        <div className="mos-modal-head">
          <div>
            <h2 className="mos-modal-title">CAMS Sign In</h2>
            <span style={{ fontSize: '11.5px', color: 'var(--text-2)' }}>Core Account Management System</span>
          </div>
          <button type="button" onClick={() => setIsOpen(false)} className="mos-btn mos-btn-ghost mos-btn-icon" aria-label="Close">
            <X size={16} />
          </button>
        </div>

        <div className="mos-modal-body">
          {errorMessage && (
            <div className="mos-callout is-err" style={{ marginBottom: 0, padding: '8px 12px', fontSize: '12.5px' }}>
              {errorMessage}
            </div>
          )}

          <div>
            <label className="mos-label">Email</label>
            <input
              type="email"
              required
              autoComplete="username"
              placeholder="name@domain"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="mos-input"
            />
          </div>

          <div>
            <label className="mos-label">Password</label>
            <input
              type="password"
              required
              autoComplete="current-password"
              placeholder="Password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="mos-input"
            />
          </div>
        </div>

        <div className="mos-modal-foot">
          <button type="button" onClick={() => setIsOpen(false)} className="mos-btn mos-btn-secondary">
            Cancel
          </button>
          <button type="submit" disabled={isLoading} className="mos-btn mos-btn-primary">
            {isLoading ? <Loader2 size={14} className="animate-spin" /> : 'Sign In'}
          </button>
        </div>
      </form>
    </div>
  );
}
