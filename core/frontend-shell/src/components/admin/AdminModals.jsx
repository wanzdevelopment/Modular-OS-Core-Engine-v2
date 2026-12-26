import React, { useEffect } from 'react';
import { Check, Code, Copy, RefreshCw, ShieldCheck, X } from 'lucide-react';

function useEscapeClose(onClose) {
  useEffect(() => {
    const onKey = (e) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
}

export function ModuleFormModal({
  mode,
  form,
  setForm,
  loading,
  onGenerateSecret,
  onSubmit,
  onClose,
}) {
  useEscapeClose(onClose);
  const isEdit = mode === 'edit';

  return (
    <div className="mos-modal-overlay" role="dialog" aria-modal="true" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="mos-modal">
        <button onClick={onClose} className="mos-modal-close" aria-label="Đóng">
          <X size={18} />
        </button>

        <h3 style={{ fontSize: '1.25rem', fontWeight: 800, color: '#f8fafc', margin: '0 0 0.35rem' }}>
          {isEdit ? 'Chỉnh Sửa Module' : 'Đăng Ký Module Mới'}
        </h3>
        <p style={{ color: 'var(--text-muted)', fontSize: '0.84rem', margin: '0 0 1.25rem' }}>
          {isEdit
            ? 'Để trống khóa HMAC nếu muốn giữ nguyên khóa hiện tại.'
            : 'Khai báo module vệ tinh để Host Shell và Gateway tự động nạp.'}
        </p>

        <form onSubmit={onSubmit} style={{ display: 'flex', flexDirection: 'column', gap: '0.9rem' }}>
          {!isEdit && (
            <div>
              <label className="mos-label">Module ID (duy nhất)</label>
              <input
                type="text"
                required
                placeholder="starter-example"
                value={form.module_id}
                onChange={(e) => setForm({ ...form, module_id: e.target.value })}
                className="mos-input mos-mono"
              />
            </div>
          )}

          <div>
            <label className="mos-label">Tên Hiển Thị</label>
            <input
              type="text"
              required
              placeholder="Tên module"
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
              className="mos-input"
            />
          </div>

          <div className="mos-grid-2">
            <div>
              <label className="mos-label">Ngàm UI</label>
              <select
                value={form.frontend_type}
                onChange={(e) => setForm({ ...form, frontend_type: e.target.value })}
                className="mos-input"
              >
                <option value="iframe">Sandboxed Iframe</option>
                <option value="federation">Vite Federation</option>
                <option value="web-component">Web Component</option>
              </select>
            </div>

            <div>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.35rem' }}>
                <label className="mos-label" style={{ marginBottom: 0 }}>Khóa HMAC</label>
                <button
                  type="button"
                  onClick={() => setForm({ ...form, secret_key: onGenerateSecret() })}
                  style={{
                    background: 'transparent',
                    border: 'none',
                    color: '#a5b4fc',
                    fontSize: '0.73rem',
                    fontWeight: 700,
                    cursor: 'pointer',
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '0.25rem',
                  }}
                >
                  <RefreshCw size={11} /> {isEdit ? 'Đổi mới' : 'Tự sinh'}
                </button>
              </div>
              <input
                type="text"
                placeholder={isEdit ? 'Để trống giữ khóa cũ' : 'Để trống server tự sinh'}
                value={form.secret_key}
                onChange={(e) => setForm({ ...form, secret_key: e.target.value })}
                className="mos-input mos-mono"
              />
            </div>
          </div>

          <div>
            <label className="mos-label">Remote Entry URL</label>
            <input
              type="text"
              required
              placeholder="/modules/my-module/index.html"
              value={form.remote_entry_url}
              onChange={(e) => setForm({ ...form, remote_entry_url: e.target.value })}
              className="mos-input mos-mono"
            />
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: '0.45rem' }}>
            <label style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', fontSize: '0.84rem', color: '#cbd5e1', cursor: 'pointer' }}>
              <input
                type="checkbox"
                checked={form.requires_auth}
                onChange={(e) => setForm({ ...form, requires_auth: e.target.checked })}
              />
              Bắt buộc xác thực JWT (CAMS Auth)
            </label>

            {!isEdit && (
              <label style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', fontSize: '0.84rem', color: '#cbd5e1', cursor: 'pointer' }}>
                <input
                  type="checkbox"
                  checked={form.is_default_home}
                  onChange={(e) => setForm({ ...form, is_default_home: e.target.checked })}
                />
                Đặt làm Trang chủ mặc định (/)
              </label>
            )}
          </div>

          <div style={{ display: 'flex', gap: '0.75rem', marginTop: '0.5rem' }}>
            <button type="button" onClick={onClose} className="mos-btn mos-btn-secondary" style={{ flex: 1 }}>
              Hủy
            </button>
            <button type="submit" disabled={loading} className="mos-btn mos-btn-primary" style={{ flex: 2 }}>
              {loading ? 'Đang lưu...' : isEdit ? 'Lưu Thay Đổi' : 'Xác Nhận Đăng Ký'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

export function ExtensionFormModal({ form, setForm, loading, onSubmit, onClose }) {
  useEscapeClose(onClose);

  return (
    <div className="mos-modal-overlay" role="dialog" aria-modal="true" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="mos-modal" style={{ maxWidth: '460px' }}>
        <button onClick={onClose} className="mos-modal-close" aria-label="Đóng">
          <X size={18} />
        </button>
        <h3 style={{ fontSize: '1.2rem', fontWeight: 800, color: '#f8fafc', margin: '0 0 1.1rem' }}>
          Đăng Ký Tiện Ích Lõi Mới
        </h3>
        <form onSubmit={onSubmit} style={{ display: 'flex', flexDirection: 'column', gap: '0.9rem' }}>
          <div>
            <label className="mos-label">Identifier (duy nhất)</label>
            <input
              type="text"
              required
              placeholder="audit-log"
              value={form.identifier}
              onChange={(e) => setForm({ ...form, identifier: e.target.value })}
              className="mos-input mos-mono"
            />
          </div>
          <div>
            <label className="mos-label">Tên Tiện Ích</label>
            <input
              type="text"
              required
              placeholder="Audit Log Extension"
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
              className="mos-input"
            />
          </div>
          <div style={{ display: 'flex', gap: '0.75rem', marginTop: '0.5rem' }}>
            <button type="button" onClick={onClose} className="mos-btn mos-btn-secondary" style={{ flex: 1 }}>
              Hủy
            </button>
            <button type="submit" disabled={loading} className="mos-btn mos-btn-primary" style={{ flex: 2 }}>
              {loading ? 'Đang đăng ký...' : 'Đăng Ký'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

export function CredentialsModal({
  module,
  issuedSecret,
  copiedField,
  rotating,
  onCopy,
  onRotate,
  onClose,
}) {
  useEscapeClose(onClose);

  const snippet = `import { publishEvent } from '@modular-os/bridge/server';

await publishEvent({
  gatewayUrl: process.env.GATEWAY_URL || 'http://laravel-core:8000/api',
  moduleId: '${module.module_id}',
  moduleSecret: process.env.MODULE_SECRET,
  event: 'EXAMPLE_EVENT',
  payload: { ok: true },
});`;

  return (
    <div className="mos-modal-overlay" role="dialog" aria-modal="true" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="mos-modal" style={{ maxWidth: '620px', borderColor: 'rgba(16, 185, 129, 0.42)' }}>
        <button onClick={onClose} className="mos-modal-close" aria-label="Đóng">
          <X size={18} />
        </button>

        <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', marginBottom: '1.15rem' }}>
          <div className="mos-stat-icon" style={{ background: 'var(--success-soft)', color: '#6ee7b7' }}>
            <ShieldCheck size={21} />
          </div>
          <div>
            <h3 style={{ fontSize: '1.15rem', fontWeight: 800, color: '#f8fafc', margin: 0 }}>
              Thông Tin Định Danh & Khóa Ký Số
            </h3>
            <span style={{ fontSize: '0.8rem', color: 'var(--text-muted)' }}>
              Module: <strong style={{ color: '#fff' }}>{module.name}</strong>
            </span>
          </div>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.8rem', marginBottom: '1.2rem' }}>
          <div style={{ background: 'rgba(2, 6, 23, 0.6)', border: '1px solid var(--border)', borderRadius: '10px', padding: '0.8rem 1rem' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.25rem' }}>
              <span style={{ fontSize: '0.72rem', fontWeight: 700, color: 'var(--text-muted)', textTransform: 'uppercase' }}>Header: X-Module-ID</span>
              <button onClick={() => onCopy(module.module_id, 'mod_id')} className="mos-btn mos-btn-ghost mos-btn-sm">
                {copiedField === 'mod_id' ? <Check size={12} /> : <Copy size={12} />}
                {copiedField === 'mod_id' ? 'Đã chép' : 'Sao chép'}
              </button>
            </div>
            <code style={{ fontSize: '0.9rem', color: '#6ee7b7', fontWeight: 700 }}>{module.module_id}</code>
          </div>

          <div style={{
            background: 'rgba(2, 6, 23, 0.6)',
            border: issuedSecret ? '1px solid rgba(245, 158, 11, 0.5)' : '1px solid var(--border)',
            borderRadius: '10px',
            padding: '0.8rem 1rem',
          }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.25rem', gap: '0.5rem', flexWrap: 'wrap' }}>
              <span style={{ fontSize: '0.72rem', fontWeight: 700, color: 'var(--text-muted)', textTransform: 'uppercase' }}>
                {issuedSecret ? 'HMAC Secret Key (CHỈ HIỂN THỊ 1 LẦN)' : 'HMAC Secret Key (Đã mã hóa)'}
              </span>
              <div style={{ display: 'flex', gap: '0.45rem', alignItems: 'center' }}>
                {issuedSecret && (
                  <button onClick={() => onCopy(issuedSecret, 'secret_key')} className="mos-btn mos-btn-ghost mos-btn-sm">
                    {copiedField === 'secret_key' ? <Check size={12} /> : <Copy size={12} />}
                    {copiedField === 'secret_key' ? 'Đã chép' : 'Sao chép'}
                  </button>
                )}
                <button
                  onClick={() => onRotate(module)}
                  disabled={rotating}
                  className="mos-btn mos-btn-sm"
                  style={{ background: 'var(--warning-soft)', borderColor: 'rgba(245,158,11,0.35)', color: '#fcd34d' }}
                >
                  <RefreshCw size={12} /> {rotating ? 'Đang xoay...' : 'Xoay khóa'}
                </button>
              </div>
            </div>
            <code style={{ fontSize: '0.88rem', color: issuedSecret ? '#fcd34d' : 'var(--text-muted)', fontWeight: 700, wordBreak: 'break-all' }}>
              {issuedSecret || module.secret_key_preview || '(Đã mã hóa — nhấn Xoay khóa để cấp khóa mới)'}
            </code>
            {issuedSecret && (
              <p style={{ margin: '0.4rem 0 0', fontSize: '0.74rem', color: '#fcd34d' }}>
                Lưu khóa này vào biến môi trường Backend của module ngay. Đóng cửa sổ sẽ không hiển thị lại.
              </p>
            )}
          </div>
        </div>

        <div style={{ background: 'rgba(2, 6, 23, 0.5)', borderRadius: '10px', padding: '0.9rem', border: '1px solid var(--border)' }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '0.5rem' }}>
            <span style={{ fontSize: '0.74rem', fontWeight: 700, color: '#a5b4fc', display: 'flex', alignItems: 'center', gap: '0.35rem' }}>
              <Code size={13} /> @modular-os/bridge/server
            </span>
            <button onClick={() => onCopy(snippet, 'code')} className="mos-btn mos-btn-ghost mos-btn-sm">
              {copiedField === 'code' ? <Check size={12} /> : <Copy size={12} />}
              {copiedField === 'code' ? 'Đã chép' : 'Copy mã'}
            </button>
          </div>
          <pre className="mos-code-block">{snippet}</pre>
        </div>

        <div style={{ marginTop: '1.25rem', textAlign: 'right' }}>
          <button onClick={onClose} className="mos-btn mos-btn-success">Đóng</button>
        </div>
      </div>
    </div>
  );
}
