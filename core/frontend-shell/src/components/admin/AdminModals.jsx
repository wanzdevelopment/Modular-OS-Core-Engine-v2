import React, { useEffect } from 'react';
import { Check, Copy, RefreshCw, X } from 'lucide-react';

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
      <form className="mos-modal" onSubmit={onSubmit}>
        <div className="mos-modal-head">
          <h3 className="mos-modal-title">{isEdit ? 'Edit Module' : 'Register Module'}</h3>
          <button type="button" onClick={onClose} className="mos-btn mos-btn-ghost mos-btn-icon" aria-label="Close">
            <X size={16} />
          </button>
        </div>

        <div className="mos-modal-body">
          {!isEdit && (
            <div>
              <label className="mos-label">Module ID</label>
              <input
                type="text"
                required
                placeholder="example-module"
                value={form.module_id}
                onChange={(e) => setForm({ ...form, module_id: e.target.value })}
                className="mos-input mos-mono"
              />
            </div>
          )}

          <div>
            <label className="mos-label">Display Name</label>
            <input
              type="text"
              required
              placeholder="Module display name"
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
              className="mos-input"
            />
          </div>

          <div className="mos-grid-2">
            <div>
              <label className="mos-label">Mount Strategy</label>
              <select
                value={form.frontend_type}
                onChange={(e) => setForm({ ...form, frontend_type: e.target.value })}
                className="mos-select"
              >
                <option value="iframe">iframe (sandboxed)</option>
                <option value="federation">federation</option>
                <option value="web-component">web-component</option>
              </select>
            </div>

            <div>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '5px' }}>
                <label className="mos-label" style={{ marginBottom: 0 }}>HMAC Secret</label>
                <button
                  type="button"
                  onClick={() => setForm({ ...form, secret_key: onGenerateSecret() })}
                  style={{
                    background: 'transparent',
                    border: 'none',
                    color: 'var(--accent)',
                    fontSize: '11.5px',
                    fontWeight: 500,
                    cursor: 'pointer',
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '4px',
                    padding: 0,
                  }}
                >
                  <RefreshCw size={11} /> Generate
                </button>
              </div>
              <input
                type="text"
                placeholder={isEdit ? 'Blank keeps existing' : 'Blank auto-generates'}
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

          <div className="mos-grid-2">
            <div>
              <label className="mos-label">Backend URL (optional, dynamic BFF)</label>
              <input
                type="text"
                placeholder="http://my-module-api:4102"
                value={form.backend_url || ''}
                onChange={(e) => setForm({ ...form, backend_url: e.target.value })}
                className="mos-input mos-mono"
              />
            </div>

            <div>
              <label className="mos-label">Health URL (optional)</label>
              <input
                type="text"
                placeholder="http://my-module-api:4102/health"
                value={form.health_url || ''}
                onChange={(e) => setForm({ ...form, health_url: e.target.value })}
                className="mos-input mos-mono"
              />
            </div>
          </div>

          <div>
            <label className="mos-label">Allowed Events (ACL, comma-separated, optional)</label>
            <input
              type="text"
              placeholder="ORDER_CREATED, PAYMENT_* (blank = any non-core event)"
              value={form.allowed_events_text || ''}
              onChange={(e) => setForm({ ...form, allowed_events_text: e.target.value })}
              className="mos-input mos-mono"
            />
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', paddingTop: '2px' }}>
            <label style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '12.5px', color: 'var(--text-1)', cursor: 'pointer' }}>
              <input
                type="checkbox"
                checked={form.requires_auth}
                onChange={(e) => setForm({ ...form, requires_auth: e.target.checked })}
              />
              Require CAMS JWT authentication
            </label>

            {!isEdit && (
              <label style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '12.5px', color: 'var(--text-1)', cursor: 'pointer' }}>
                <input
                  type="checkbox"
                  checked={form.is_default_home}
                  onChange={(e) => setForm({ ...form, is_default_home: e.target.checked })}
                />
                Delegate root route (/) to this module
              </label>
            )}
          </div>
        </div>

        <div className="mos-modal-foot">
          <button type="button" onClick={onClose} className="mos-btn mos-btn-secondary">Cancel</button>
          <button type="submit" disabled={loading} className="mos-btn mos-btn-primary">
            {loading ? 'Saving...' : isEdit ? 'Save Changes' : 'Register Module'}
          </button>
        </div>
      </form>
    </div>
  );
}

export function ExtensionFormModal({ form, setForm, loading, onSubmit, onClose }) {
  useEscapeClose(onClose);

  return (
    <div className="mos-modal-overlay" role="dialog" aria-modal="true" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <form className="mos-modal" style={{ maxWidth: '440px' }} onSubmit={onSubmit}>
        <div className="mos-modal-head">
          <h3 className="mos-modal-title">Register Extension</h3>
          <button type="button" onClick={onClose} className="mos-btn mos-btn-ghost mos-btn-icon" aria-label="Close">
            <X size={16} />
          </button>
        </div>

        <div className="mos-modal-body">
          <div>
            <label className="mos-label">Identifier</label>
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
            <label className="mos-label">Display Name</label>
            <input
              type="text"
              required
              placeholder="Audit Log Extension"
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
              className="mos-input"
            />
          </div>
          <div>
            <label className="mos-label">Shell Slot (optional)</label>
            <select
              value={form.slot || ''}
              onChange={(e) => setForm({ ...form, slot: e.target.value })}
              className="mos-select"
            >
              <option value="">none (backend only)</option>
              <option value="workspace-banner">workspace-banner</option>
              <option value="header-right">header-right</option>
              <option value="global-overlay">global-overlay</option>
            </select>
          </div>
          <div>
            <label className="mos-label">Runtime Entry URL (optional, .mjs or .html)</label>
            <input
              type="text"
              placeholder="/modules/my-ext/widget.mjs"
              value={form.entry_url || ''}
              onChange={(e) => setForm({ ...form, entry_url: e.target.value })}
              className="mos-input mos-mono"
            />
          </div>
        </div>

        <div className="mos-modal-foot">
          <button type="button" onClick={onClose} className="mos-btn mos-btn-secondary">Cancel</button>
          <button type="submit" disabled={loading} className="mos-btn mos-btn-primary">
            {loading ? 'Saving...' : 'Register'}
          </button>
        </div>
      </form>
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
      <div className="mos-modal" style={{ maxWidth: '600px' }}>
        <div className="mos-modal-head">
          <div>
            <h3 className="mos-modal-title">Module Credentials</h3>
            <span className="mos-mono" style={{ fontSize: '11.5px', color: 'var(--text-2)' }}>{module.module_id}</span>
          </div>
          <button type="button" onClick={onClose} className="mos-btn mos-btn-ghost mos-btn-icon" aria-label="Close">
            <X size={16} />
          </button>
        </div>

        <div className="mos-modal-body">
          <div className="mos-panel">
            <div className="mos-kv-row">
              <span className="mos-kv-key">X-Module-ID</span>
              <div style={{ display: 'inline-flex', alignItems: 'center', gap: '8px' }}>
                <code style={{ fontSize: '12px' }}>{module.module_id}</code>
                <button type="button" onClick={() => onCopy(module.module_id, 'mod_id')} className="mos-btn mos-btn-ghost mos-btn-sm">
                  {copiedField === 'mod_id' ? <Check size={12} /> : <Copy size={12} />}
                  {copiedField === 'mod_id' ? 'Copied' : 'Copy'}
                </button>
              </div>
            </div>
            <div className="mos-kv-row" style={{ flexDirection: 'column', alignItems: 'stretch', gap: '6px' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                <span className="mos-kv-key">
                  {issuedSecret ? 'HMAC Secret (shown once)' : 'HMAC Secret (encrypted)'}
                </span>
                <div style={{ display: 'inline-flex', gap: '6px' }}>
                  {issuedSecret && (
                    <button type="button" onClick={() => onCopy(issuedSecret, 'secret_key')} className="mos-btn mos-btn-secondary mos-btn-sm">
                      {copiedField === 'secret_key' ? <Check size={12} /> : <Copy size={12} />}
                      {copiedField === 'secret_key' ? 'Copied' : 'Copy'}
                    </button>
                  )}
                  <button type="button" onClick={() => onRotate(module)} disabled={rotating} className="mos-btn mos-btn-danger mos-btn-sm">
                    <RefreshCw size={12} /> {rotating ? 'Rotating...' : 'Rotate Secret'}
                  </button>
                </div>
              </div>
              <code className="mos-code" style={{ color: issuedSecret ? 'var(--warn)' : 'var(--text-1)', wordBreak: 'break-all' }}>
                {issuedSecret || module.secret_key_preview || 'encrypted (rotate to issue a new key)'}
              </code>
            </div>
          </div>

          {issuedSecret && (
            <div className="mos-callout is-warn" style={{ marginBottom: 0 }}>
              <span style={{ fontSize: '12px' }}>
                Store this secret in your module backend <code>MODULE_SECRET</code> environment variable now. It cannot be retrieved after closing this dialog.
              </span>
            </div>
          )}

          <div>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '6px' }}>
              <span className="mos-label" style={{ marginBottom: 0 }}>@modular-os/bridge/server usage</span>
              <button type="button" onClick={() => onCopy(snippet, 'code')} className="mos-btn mos-btn-ghost mos-btn-sm">
                {copiedField === 'code' ? <Check size={12} /> : <Copy size={12} />}
                {copiedField === 'code' ? 'Copied' : 'Copy'}
              </button>
            </div>
            <pre className="mos-code">{snippet}</pre>
          </div>
        </div>

        <div className="mos-modal-foot">
          <button type="button" onClick={onClose} className="mos-btn mos-btn-secondary">Close</button>
        </div>
      </div>
    </div>
  );
}

export function ImportManifestModal({ loading, onSubmit, onClose }) {
  useEscapeClose(onClose);
  const [rawJson, setRawJson] = React.useState('');
  const [parseError, setParseError] = React.useState('');

  const handleFile = (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      setRawJson(String(reader.result || ''));
      setParseError('');
    };
    reader.readAsText(file);
  };

  const handleSubmit = (e) => {
    e.preventDefault();
    try {
      const parsed = JSON.parse(rawJson);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        setParseError('Manifest must be a JSON object.');
        return;
      }
      setParseError('');
      onSubmit(parsed);
    } catch (err) {
      setParseError('Invalid JSON: ' + err.message);
    }
  };

  return (
    <div className="mos-modal-overlay" role="dialog" aria-modal="true" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <form className="mos-modal" style={{ maxWidth: '580px' }} onSubmit={handleSubmit}>
        <div className="mos-modal-head">
          <h3 className="mos-modal-title">Import Module Manifest</h3>
          <button type="button" onClick={onClose} className="mos-btn mos-btn-ghost mos-btn-icon" aria-label="Close">
            <X size={16} />
          </button>
        </div>

        <div className="mos-modal-body">
          <div>
            <label className="mos-label">Load manifest.json file</label>
            <input type="file" accept=".json,application/json" onChange={handleFile} className="mos-input" style={{ paddingTop: '6px' }} />
          </div>

          <div>
            <label className="mos-label">Manifest JSON</label>
            <textarea
              required
              rows={10}
              value={rawJson}
              onChange={(e) => { setRawJson(e.target.value); setParseError(''); }}
              placeholder='{"module_id":"notes","name":"Notes","remote_entry_url":"/modules/notes/index.html"}'
              className="mos-input mos-mono"
              style={{ height: 'auto', padding: '10px', resize: 'vertical', lineHeight: 1.45 }}
            />
          </div>

          {parseError && (
            <div className="mos-callout is-err" style={{ marginBottom: 0 }}>
              <span style={{ fontSize: '12px' }}>{parseError}</span>
            </div>
          )}
        </div>

        <div className="mos-modal-foot">
          <button type="button" onClick={onClose} className="mos-btn mos-btn-secondary">Cancel</button>
          <button type="submit" disabled={loading || !rawJson.trim()} className="mos-btn mos-btn-primary">
            {loading ? 'Importing...' : 'Import & Sync'}
          </button>
        </div>
      </form>
    </div>
  );
}

export function UserFormModal({ mode, form, setForm, loading, onSubmit, onClose }) {
  useEscapeClose(onClose);
  const isEdit = mode === 'edit';

  return (
    <div className="mos-modal-overlay" role="dialog" aria-modal="true" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <form className="mos-modal" style={{ maxWidth: '460px' }} onSubmit={onSubmit}>
        <div className="mos-modal-head">
          <h3 className="mos-modal-title">{isEdit ? 'Edit User' : 'Add User'}</h3>
          <button type="button" onClick={onClose} className="mos-btn mos-btn-ghost mos-btn-icon" aria-label="Close">
            <X size={16} />
          </button>
        </div>

        <div className="mos-modal-body">
          {!isEdit && (
            <div>
              <label className="mos-label">Email</label>
              <input
                type="email"
                required
                value={form.email}
                onChange={(e) => setForm({ ...form, email: e.target.value })}
                className="mos-input"
              />
            </div>
          )}

          <div>
            <label className="mos-label">Display Name</label>
            <input
              type="text"
              required
              value={form.display_name}
              onChange={(e) => setForm({ ...form, display_name: e.target.value })}
              className="mos-input"
            />
          </div>

          <div className="mos-grid-2">
            <div>
              <label className="mos-label">Role</label>
              <select
                value={form.global_role}
                onChange={(e) => setForm({ ...form, global_role: e.target.value })}
                className="mos-select"
              >
                <option value="user">user</option>
                <option value="admin">admin</option>
                <option value="super_admin">super_admin</option>
              </select>
            </div>
            <div>
              <label className="mos-label">Status</label>
              <select
                value={form.status}
                onChange={(e) => setForm({ ...form, status: e.target.value })}
                className="mos-select"
              >
                <option value="active">active</option>
                <option value="inactive">inactive</option>
                <option value="banned">banned</option>
              </select>
            </div>
          </div>

          <div>
            <label className="mos-label">{isEdit ? 'Reset Password (optional, min 10)' : 'Password (min 10)'}</label>
            <input
              type="password"
              required={!isEdit}
              minLength={10}
              value={form.password}
              onChange={(e) => setForm({ ...form, password: e.target.value })}
              className="mos-input"
            />
          </div>
        </div>

        <div className="mos-modal-foot">
          <button type="button" onClick={onClose} className="mos-btn mos-btn-secondary">Cancel</button>
          <button type="submit" disabled={loading} className="mos-btn mos-btn-primary">
            {loading ? 'Saving...' : isEdit ? 'Save Changes' : 'Create User'}
          </button>
        </div>
      </form>
    </div>
  );
}
