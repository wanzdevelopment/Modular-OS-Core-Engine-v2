import React from 'react';
import { Check, Code, Copy, RefreshCw, ShieldCheck, X } from 'lucide-react';
import { adminStyles as s } from './adminStyles';

export function ModuleFormModal({
  mode,
  form,
  setForm,
  loading,
  onGenerateSecret,
  onSubmit,
  onClose,
}) {
  const isEdit = mode === 'edit';

  return (
    <div style={s.modalOverlay}>
      <div style={s.modalCard}>
        <button onClick={onClose} style={s.closeBtn} aria-label="Đóng">
          <X size={20} />
        </button>

        <h3 style={{ fontSize: '1.3rem', fontWeight: '800', color: '#f8fafc', margin: '0 0 0.4rem' }}>
          {isEdit ? 'Chỉnh Sửa Module' : 'Đăng Ký Module Mới vào Lõi'}
        </h3>
        <p style={{ color: '#94a3b8', fontSize: '0.85rem', margin: '0 0 1.25rem' }}>
          {isEdit
            ? 'Để trống khóa HMAC nếu muốn giữ nguyên khóa hiện tại.'
            : 'Khai báo module vệ tinh để Host Shell và Gateway tự động nạp.'}
        </p>

        <form onSubmit={onSubmit} style={{ display: 'flex', flexDirection: 'column', gap: '0.9rem' }}>
          {!isEdit && (
            <div>
              <label style={s.label}>Module ID (duy nhất)</label>
              <input
                type="text"
                required
                placeholder="starter-example"
                value={form.module_id}
                onChange={(e) => setForm({ ...form, module_id: e.target.value })}
                style={s.input}
              />
            </div>
          )}

          <div>
            <label style={s.label}>Tên Hiển Thị</label>
            <input
              type="text"
              required
              placeholder="Tên module"
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
              style={s.input}
            />
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.75rem' }}>
            <div>
              <label style={s.label}>Ngàm UI</label>
              <select
                value={form.frontend_type}
                onChange={(e) => setForm({ ...form, frontend_type: e.target.value })}
                style={s.input}
              >
                <option value="iframe">Sandboxed Iframe</option>
                <option value="federation">Vite Federation</option>
                <option value="web-component">Web Component</option>
              </select>
            </div>

            <div>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.35rem' }}>
                <label style={{ ...s.label, marginBottom: 0 }}>Khóa HMAC</label>
                <button
                  type="button"
                  onClick={() => setForm({ ...form, secret_key: onGenerateSecret() })}
                  style={{
                    background: 'transparent',
                    border: 'none',
                    color: '#818cf8',
                    fontSize: '0.75rem',
                    fontWeight: '600',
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
                style={s.input}
              />
            </div>
          </div>

          <div>
            <label style={s.label}>Remote Entry URL</label>
            <input
              type="text"
              required
              placeholder="/modules/my-module/index.html"
              value={form.remote_entry_url}
              onChange={(e) => setForm({ ...form, remote_entry_url: e.target.value })}
              style={s.input}
            />
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: '0.45rem' }}>
            <label style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', fontSize: '0.85rem', color: '#cbd5e1', cursor: 'pointer' }}>
              <input
                type="checkbox"
                checked={form.requires_auth}
                onChange={(e) => setForm({ ...form, requires_auth: e.target.checked })}
              />
              Bắt buộc xác thực JWT (CAMS Auth)
            </label>

            {!isEdit && (
              <label style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', fontSize: '0.85rem', color: '#cbd5e1', cursor: 'pointer' }}>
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
            <button
              type="button"
              onClick={onClose}
              style={{ ...s.btnGhost, flex: 1, padding: '0.75rem', fontWeight: '600' }}
            >
              Hủy Bỏ
            </button>
            <button type="submit" disabled={loading} style={{ ...s.btnPrimary, flex: 2, padding: '0.75rem' }}>
              {loading ? 'Đang lưu...' : isEdit ? 'Lưu Thay Đổi' : 'Xác Nhận Đăng Ký'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

export function ExtensionFormModal({ form, setForm, loading, onSubmit, onClose }) {
  return (
    <div style={s.modalOverlay}>
      <div style={{ ...s.modalCard, maxWidth: '460px' }}>
        <button onClick={onClose} style={s.closeBtn} aria-label="Đóng">
          <X size={20} />
        </button>
        <h3 style={{ fontSize: '1.25rem', fontWeight: '800', color: '#f8fafc', margin: '0 0 1rem' }}>
          Đăng Ký Tiện Ích Lõi Mới
        </h3>
        <form onSubmit={onSubmit} style={{ display: 'flex', flexDirection: 'column', gap: '0.9rem' }}>
          <div>
            <label style={s.label}>Identifier (duy nhất)</label>
            <input
              type="text"
              required
              placeholder="audit-log"
              value={form.identifier}
              onChange={(e) => setForm({ ...form, identifier: e.target.value })}
              style={s.input}
            />
          </div>
          <div>
            <label style={s.label}>Tên Tiện Ích</label>
            <input
              type="text"
              required
              placeholder="Audit Log Extension"
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
              style={s.input}
            />
          </div>
          <div style={{ display: 'flex', gap: '0.75rem', marginTop: '0.5rem' }}>
            <button type="button" onClick={onClose} style={{ ...s.btnGhost, flex: 1, padding: '0.75rem', fontWeight: '600' }}>
              Hủy
            </button>
            <button type="submit" disabled={loading} style={{ ...s.btnPrimary, flex: 2, padding: '0.75rem' }}>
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
  const snippet = `import { publishEvent } from '@modular-os/bridge/server';

await publishEvent({
  gatewayUrl: process.env.GATEWAY_URL || 'http://laravel-core:8000/api',
  moduleId: '${module.module_id}',
  moduleSecret: process.env.MODULE_SECRET,
  event: 'EXAMPLE_EVENT',
  payload: { ok: true },
});`;

  return (
    <div style={s.modalOverlay}>
      <div style={{ ...s.modalCard, maxWidth: '620px', border: '1px solid rgba(16, 185, 129, 0.4)' }}>
        <button onClick={onClose} style={s.closeBtn} aria-label="Đóng">
          <X size={20} />
        </button>

        <div style={{ display: 'flex', alignItems: 'center', gap: '0.65rem', marginBottom: '1rem' }}>
          <div style={{ width: '38px', height: '38px', borderRadius: '10px', background: 'rgba(16, 185, 129, 0.15)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
            <ShieldCheck size={22} color="#10b981" />
          </div>
          <div>
            <h3 style={{ fontSize: '1.2rem', fontWeight: '800', color: '#f8fafc', margin: 0 }}>
              Thông Tin Định Danh & Khóa Ký Số
            </h3>
            <span style={{ fontSize: '0.8rem', color: '#94a3b8' }}>
              Module: <strong style={{ color: '#fff' }}>{module.name}</strong>
            </span>
          </div>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.8rem', marginBottom: '1.25rem' }}>
          <div style={{ background: 'rgba(15, 23, 42, 0.9)', border: '1px solid rgba(255, 255, 255, 0.08)', borderRadius: '10px', padding: '0.75rem 1rem' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.25rem' }}>
              <span style={{ fontSize: '0.75rem', fontWeight: '700', color: '#94a3b8', textTransform: 'uppercase' }}>Header: X-Module-ID</span>
              <button
                onClick={() => onCopy(module.module_id, 'mod_id')}
                style={{ background: 'transparent', border: 'none', color: copiedField === 'mod_id' ? '#34d399' : '#818cf8', fontSize: '0.75rem', fontWeight: '600', cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: '0.25rem' }}
              >
                {copiedField === 'mod_id' ? <Check size={13} /> : <Copy size={13} />}
                {copiedField === 'mod_id' ? 'Đã sao chép!' : 'Sao chép'}
              </button>
            </div>
            <code style={{ fontSize: '0.9rem', color: '#6ee7b7', fontWeight: '700' }}>{module.module_id}</code>
          </div>

          <div style={{
            background: 'rgba(15, 23, 42, 0.9)',
            border: issuedSecret ? '1px solid rgba(245, 158, 11, 0.5)' : '1px solid rgba(255, 255, 255, 0.08)',
            borderRadius: '10px',
            padding: '0.75rem 1rem',
          }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.25rem' }}>
              <span style={{ fontSize: '0.75rem', fontWeight: '700', color: '#94a3b8', textTransform: 'uppercase' }}>
                {issuedSecret ? 'HMAC Secret Key (CHỈ HIỂN THỊ 1 LẦN)' : 'HMAC Secret Key (Đã mã hóa)'}
              </span>
              <div style={{ display: 'flex', gap: '0.75rem', alignItems: 'center' }}>
                {issuedSecret && (
                  <button
                    onClick={() => onCopy(issuedSecret, 'secret_key')}
                    style={{ background: 'transparent', border: 'none', color: copiedField === 'secret_key' ? '#34d399' : '#818cf8', fontSize: '0.75rem', fontWeight: '600', cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: '0.25rem' }}
                  >
                    {copiedField === 'secret_key' ? <Check size={13} /> : <Copy size={13} />}
                    {copiedField === 'secret_key' ? 'Đã sao chép!' : 'Sao chép'}
                  </button>
                )}
                <button
                  onClick={() => onRotate(module)}
                  disabled={rotating}
                  style={{ background: 'transparent', border: 'none', color: '#f59e0b', fontSize: '0.75rem', fontWeight: '600', cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: '0.25rem' }}
                >
                  <RefreshCw size={12} /> {rotating ? 'Đang xoay...' : 'Xoay khóa'}
                </button>
              </div>
            </div>
            <code style={{ fontSize: '0.9rem', color: issuedSecret ? '#fbbf24' : '#94a3b8', fontWeight: '700', wordBreak: 'break-all' }}>
              {issuedSecret || module.secret_key_preview || '(Đã mã hóa — nhấn Xoay khóa để cấp khóa mới)'}
            </code>
            {issuedSecret && (
              <p style={{ margin: '0.4rem 0 0', fontSize: '0.75rem', color: '#fbbf24' }}>
                Lưu khóa này vào biến môi trường Backend của module ngay. Đóng cửa sổ sẽ không hiển thị lại.
              </p>
            )}
          </div>
        </div>

        <div style={{ background: 'rgba(3, 7, 18, 0.7)', borderRadius: '10px', padding: '1rem', border: '1px solid rgba(255, 255, 255, 0.05)' }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '0.5rem' }}>
            <span style={{ fontSize: '0.75rem', fontWeight: '700', color: '#818cf8', display: 'flex', alignItems: 'center', gap: '0.35rem' }}>
              <Code size={13} /> Sử dụng SDK server (`@modular-os/bridge/server`)
            </span>
            <button
              onClick={() => onCopy(snippet, 'code')}
              style={{ background: 'transparent', border: 'none', color: copiedField === 'code' ? '#34d399' : '#94a3b8', fontSize: '0.7rem', cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: '0.25rem' }}
            >
              {copiedField === 'code' ? <Check size={12} /> : <Copy size={12} />}
              {copiedField === 'code' ? 'Đã sao chép!' : 'Copy mã'}
            </button>
          </div>
          <pre style={{ margin: 0, fontSize: '0.75rem', color: '#a7f3d0', fontFamily: 'monospace', overflowX: 'auto', lineHeight: '1.45' }}>
            {snippet}
          </pre>
        </div>

        <div style={{ marginTop: '1.25rem', textAlign: 'right' }}>
          <button onClick={onClose} style={{ ...s.btnPrimary, background: '#10b981', padding: '0.65rem 1.5rem' }}>
            Đóng
          </button>
        </div>
      </div>
    </div>
  );
}
