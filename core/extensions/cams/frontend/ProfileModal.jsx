import React, { useEffect, useState } from 'react';
import { CoreAuth } from '@modular-os/bridge';
import { Loader2, X } from 'lucide-react';
import { api } from '../../../frontend-shell/src/api/apiClient';

/**
 * ProfileModal: Self-service display name, avatar URL, and password change dialog for signed-in users.
 */
export function ProfileModal() {
  const [isOpen, setIsOpen] = useState(false);
  const [user, setUser] = useState(CoreAuth.getUser());
  const [displayName, setDisplayName] = useState('');
  const [avatar, setAvatar] = useState('');
  const [profileSaving, setProfileSaving] = useState(false);
  const [profileFeedback, setProfileFeedback] = useState(null);

  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [passwordSaving, setPasswordSaving] = useState(false);
  const [passwordFeedback, setPasswordFeedback] = useState(null);

  useEffect(() => {
    const onOpen = () => {
      const current = CoreAuth.getUser();
      if (!current) return;
      setUser(current);
      setDisplayName(current.displayName || '');
      setAvatar(current.avatar || '');
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      setProfileFeedback(null);
      setPasswordFeedback(null);
      setIsOpen(true);
    };

    const onAuth = () => {
      const current = CoreAuth.getUser();
      setUser(current);
      if (!current) setIsOpen(false);
    };

    const onKey = (e) => {
      if (e.key === 'Escape') setIsOpen(false);
    };

    window.addEventListener('MODULAR_OS_OPEN_PROFILE', onOpen);
    window.addEventListener('MODULAR_OS_AUTH_CHANGED', onAuth);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('MODULAR_OS_OPEN_PROFILE', onOpen);
      window.removeEventListener('MODULAR_OS_AUTH_CHANGED', onAuth);
      window.removeEventListener('keydown', onKey);
    };
  }, []);

  if (!isOpen || !user) return null;

  const handleSaveProfile = async (e) => {
    e.preventDefault();
    setProfileSaving(true);
    setProfileFeedback(null);
    try {
      const data = await api.post('/extensions/cams/profile/update', {
        displayName: displayName.trim(),
        avatar: avatar.trim() || null,
      });
      if (data?.user) {
        CoreAuth.setUser(data.user);
      }
      setProfileFeedback({ type: 'ok', message: data?.message || 'Profile updated.' });
    } catch (err) {
      setProfileFeedback({ type: 'err', message: err.message });
    } finally {
      setProfileSaving(false);
    }
  };

  const handleChangePassword = async (e) => {
    e.preventDefault();
    setPasswordSaving(true);
    setPasswordFeedback(null);
    try {
      const data = await api.post('/extensions/cams/password', {
        current_password: currentPassword,
        new_password: newPassword,
        new_password_confirmation: confirmPassword,
      });
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      setPasswordFeedback({ type: 'ok', message: data?.message || 'Password updated.' });
    } catch (err) {
      setPasswordFeedback({ type: 'err', message: err.message });
    } finally {
      setPasswordSaving(false);
    }
  };

  return (
    <div
      className="mos-modal-overlay"
      role="dialog"
      aria-modal="true"
      aria-label="Account settings"
      onClick={(e) => e.target === e.currentTarget && setIsOpen(false)}
    >
      <div className="mos-modal" style={{ maxWidth: '460px' }}>
        <div className="mos-modal-head">
          <div>
            <h2 className="mos-modal-title">Account Settings</h2>
            <span style={{ fontSize: '11.5px', color: 'var(--text-2)' }}>
              {user.email} · <span className="mos-tag">{user.globalRole}</span>
            </span>
          </div>
          <button
            type="button"
            onClick={() => setIsOpen(false)}
            className="mos-btn mos-btn-ghost mos-btn-icon"
            aria-label="Close"
          >
            <X size={16} />
          </button>
        </div>

        <div className="mos-modal-body" style={{ gap: '20px' }}>
          <form onSubmit={handleSaveProfile} style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
            <div style={{ fontSize: '12px', fontWeight: 600, color: 'var(--text-0)', borderBottom: '1px solid var(--border)', paddingBottom: '6px' }}>
              Profile
            </div>

            {profileFeedback && (
              <div
                className={`mos-callout ${profileFeedback.type === 'ok' ? 'is-accent' : 'is-err'}`}
                style={{ marginBottom: 0, padding: '8px 12px', fontSize: '12px' }}
              >
                {profileFeedback.message}
              </div>
            )}

            <div>
              <label className="mos-label" htmlFor="profile-display-name">Display Name</label>
              <input
                id="profile-display-name"
                type="text"
                maxLength={100}
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                className="mos-input"
              />
            </div>

            <div>
              <label className="mos-label" htmlFor="profile-avatar-url">Avatar URL (optional)</label>
              <input
                id="profile-avatar-url"
                type="url"
                maxLength={500}
                placeholder="https://example.com/avatar.png"
                value={avatar}
                onChange={(e) => setAvatar(e.target.value)}
                className="mos-input"
              />
            </div>

            <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
              <button type="submit" disabled={profileSaving} className="mos-btn mos-btn-secondary mos-btn-sm">
                {profileSaving ? <Loader2 size={13} className="animate-spin" /> : 'Save Profile'}
              </button>
            </div>
          </form>

          <form onSubmit={handleChangePassword} style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
            <div style={{ fontSize: '12px', fontWeight: 600, color: 'var(--text-0)', borderBottom: '1px solid var(--border)', paddingBottom: '6px' }}>
              Change Password
            </div>

            {passwordFeedback && (
              <div
                className={`mos-callout ${passwordFeedback.type === 'ok' ? 'is-accent' : 'is-err'}`}
                style={{ marginBottom: 0, padding: '8px 12px', fontSize: '12px' }}
              >
                {passwordFeedback.message}
              </div>
            )}

            <div>
              <label className="mos-label" htmlFor="profile-current-password">Current Password</label>
              <input
                id="profile-current-password"
                type="password"
                required
                autoComplete="current-password"
                value={currentPassword}
                onChange={(e) => setCurrentPassword(e.target.value)}
                className="mos-input"
              />
            </div>

            <div>
              <label className="mos-label" htmlFor="profile-new-password">New Password (min 10 chars)</label>
              <input
                id="profile-new-password"
                type="password"
                required
                minLength={10}
                maxLength={128}
                autoComplete="new-password"
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                className="mos-input"
              />
            </div>

            <div>
              <label className="mos-label" htmlFor="profile-confirm-password">Confirm New Password</label>
              <input
                id="profile-confirm-password"
                type="password"
                required
                minLength={10}
                maxLength={128}
                autoComplete="new-password"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                className="mos-input"
              />
            </div>

            <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
              <button type="submit" disabled={passwordSaving} className="mos-btn mos-btn-primary mos-btn-sm">
                {passwordSaving ? <Loader2 size={13} className="animate-spin" /> : 'Update Password'}
              </button>
            </div>
          </form>
        </div>
      </div>
    </div>
  );
}
