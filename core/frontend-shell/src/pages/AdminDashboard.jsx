import React, { useCallback, useEffect, useState } from 'react';
import { CoreAuth, CoreBridge } from '@modular-os/bridge';
import { Activity, CheckCircle2, Layers, Puzzle, RefreshCw, ShieldAlert, ShieldCheck, Sliders, XCircle } from 'lucide-react';
import { api } from '../api/apiClient';
import { ModulesTab } from '../components/admin/ModulesTab';
import { ExtensionsTab } from '../components/admin/ExtensionsTab';
import { HealthTab } from '../components/admin/HealthTab';
import { CredentialsModal, ExtensionFormModal, ModuleFormModal } from '../components/admin/AdminModals';

const EMPTY_MODULE_FORM = {
  module_id: '',
  name: '',
  frontend_type: 'iframe',
  remote_entry_url: '',
  secret_key: '',
  requires_auth: false,
  is_default_home: false,
};

function generateRandomSecret() {
  const arr = new Uint8Array(24);
  crypto.getRandomValues(arr);
  return 'mos_' + Array.from(arr, (b) => b.toString(16).padStart(2, '0')).join('');
}

export function AdminDashboard({ onRefresh: onGlobalRefresh }) {
  const [user, setUser] = useState(CoreAuth.getUser());
  const [modules, setModules] = useState([]);
  const [extensions, setExtensions] = useState([]);
  const [healthStatus, setHealthStatus] = useState(null);
  const [eventLogs, setEventLogs] = useState([]);
  const [activeTab, setActiveTab] = useState('modules');
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [actionLoading, setActionLoading] = useState(null);
  const [feedback, setFeedback] = useState(null);

  const [showAddModuleModal, setShowAddModuleModal] = useState(false);
  const [showAddExtModal, setShowAddExtModal] = useState(false);
  const [editingModule, setEditingModule] = useState(null);
  const [credentialsModule, setCredentialsModule] = useState(null);
  const [issuedSecret, setIssuedSecret] = useState(null);
  const [copiedField, setCopiedField] = useState(null);

  const [moduleForm, setModuleForm] = useState(EMPTY_MODULE_FORM);
  const [editModuleForm, setEditModuleForm] = useState(EMPTY_MODULE_FORM);
  const [extForm, setExtForm] = useState({ identifier: '', name: '' });

  useEffect(() => {
    const onAuth = () => setUser(CoreAuth.getUser());
    window.addEventListener('MODULAR_OS_AUTH_CHANGED', onAuth);
    return () => window.removeEventListener('MODULAR_OS_AUTH_CHANGED', onAuth);
  }, []);

  const isSuperAdmin = user?.globalRole === 'super_admin';

  const fetchAllData = useCallback(async () => {
    setIsRefreshing(true);
    try {
      const [modData, extData, hData, logData] = await Promise.all([
        api.get('/admin/modules'),
        api.get('/admin/extensions'),
        api.get('/health'),
        api.get('/admin/event-bus/logs'),
      ]);
      setModules(modData.modules || []);
      setExtensions(extData.extensions || []);
      setHealthStatus(hData.checks);
      setEventLogs(logData.logs || []);
    } catch (e) {
      setFeedback({ type: 'error', message: 'Không thể kết nối API Core: ' + e.message });
    } finally {
      setIsRefreshing(false);
    }
  }, []);

  useEffect(() => {
    if (!isSuperAdmin) return;
    fetchAllData();
    const events = [
      'MODULE_REGISTERED',
      'MODULE_UPDATED',
      'MODULE_DELETED',
      'MODULE_STATUS_CHANGED',
      'MODULE_HOME_CHANGED',
      'EXTENSION_REGISTERED',
      'EXTENSION_STATUS_CHANGED',
      'STARTER_MESSAGE_SENT',
      'USER_PROFILE_UPDATED',
    ];
    const unsubs = events.map((ev) => CoreBridge.on(ev, fetchAllData));
    return () => unsubs.forEach((fn) => fn());
  }, [isSuperAdmin, fetchAllData]);

  useEffect(() => {
    if (!isSuperAdmin || activeTab !== 'health') return;
    const timer = setInterval(fetchAllData, 15000);
    return () => clearInterval(timer);
  }, [isSuperAdmin, activeTab, fetchAllData]);

  const notifyChange = (message) => {
    setFeedback({ type: 'success', message });
    setTimeout(() => setFeedback(null), 4000);
    fetchAllData();
    onGlobalRefresh?.();
  };

  const runAction = async (key, fn) => {
    setActionLoading(key);
    try {
      await fn();
    } catch (err) {
      setFeedback({ type: 'error', message: err.message });
      setTimeout(() => setFeedback(null), 5000);
    } finally {
      setActionLoading(null);
    }
  };

  const copyToClipboard = (text, fieldName) => {
    if (!text) return;
    navigator.clipboard.writeText(text);
    setCopiedField(fieldName);
    setTimeout(() => setCopiedField(null), 2500);
  };

  const handleCreateModule = (e) => {
    e.preventDefault();
    runAction('create-module', async () => {
      const payload = { ...moduleForm };
      if (!payload.secret_key) delete payload.secret_key;
      const res = await api.post('/admin/modules', payload);
      notifyChange(res.message);
      setShowAddModuleModal(false);
      setModuleForm(EMPTY_MODULE_FORM);
      if (res.module && res.issued_secret) {
        setCredentialsModule(res.module);
        setIssuedSecret(res.issued_secret);
      }
    });
  };

  const handleOpenEdit = (mod) => {
    setEditingModule(mod);
    setEditModuleForm({
      module_id: mod.module_id,
      name: mod.name || '',
      frontend_type: mod.frontend_type || 'iframe',
      remote_entry_url: mod.remote_entry_url || mod.url || '',
      secret_key: '',
      requires_auth: Boolean(mod.requires_auth),
      is_default_home: Boolean(mod.is_default_home),
    });
  };

  const handleUpdateModule = (e) => {
    e.preventDefault();
    if (!editingModule) return;
    runAction(`edit-mod-${editingModule.id}`, async () => {
      const payload = { ...editModuleForm };
      if (!payload.secret_key) delete payload.secret_key;
      const res = await api.put(`/admin/modules/${editingModule.id}`, payload);
      notifyChange(res.message);
      setEditingModule(null);
      if (res.module && res.issued_secret) {
        setCredentialsModule(res.module);
        setIssuedSecret(res.issued_secret);
      }
    });
  };

  const handleRotateSecret = (mod) => {
    if (!window.confirm(`Xoay khóa HMAC mới cho module [${mod.name}]? Khóa cũ sẽ hết hiệu lực ngay.`)) return;
    runAction(`rotate-mod-${mod.id}`, async () => {
      const res = await api.post(`/admin/modules/${mod.id}/rotate-secret`);
      notifyChange(res.message);
      setCredentialsModule(res.module || mod);
      setIssuedSecret(res.issued_secret || null);
    });
  };

  const handleCreateExtension = (e) => {
    e.preventDefault();
    runAction('create-ext', async () => {
      const res = await api.post('/admin/extensions', extForm);
      notifyChange(res.message);
      setShowAddExtModal(false);
      setExtForm({ identifier: '', name: '' });
    });
  };

  if (!isSuperAdmin) {
    return (
      <div className="mos-container" style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', minHeight: '72vh' }}>
        <div className="mos-card" style={{ maxWidth: '500px', padding: '2.5rem', textAlign: 'center', borderColor: 'rgba(239, 68, 68, 0.35)' }}>
          <div className="mos-stat-icon" style={{ margin: '0 auto 1rem', width: '56px', height: '56px', borderRadius: '50%', background: 'var(--danger-soft)', color: '#f87171' }}>
            <ShieldAlert size={30} />
          </div>
          <h2 style={{ fontSize: '1.35rem', fontWeight: 800, color: '#fca5a5', margin: '0 0 0.65rem' }}>
            Yêu cầu quyền Super Admin
          </h2>
          <p style={{ color: 'var(--text-muted)', fontSize: '0.9rem', lineHeight: 1.6, margin: '0 0 1.5rem' }}>
            Khu vực Quản trị Hạt nhân yêu cầu quyền <strong>super_admin</strong>. Hiện tại: {user ? `${user.email} (${user.globalRole})` : 'Chưa đăng nhập'}.
          </p>
          <button onClick={() => CoreAuth.requireLogin()} className="mos-btn mos-btn-primary mos-btn-lg">
            <ShieldCheck size={18} /> Đăng nhập Super Admin
          </button>
        </div>
      </div>
    );
  }

  const activeModules = modules.filter((m) => m.is_active).length;
  const activeExtensions = extensions.filter((e) => e.is_active).length;
  const infraHealthy = healthStatus?.database === 'connected' && healthStatus?.redis === 'connected';

  const tabs = [
    { id: 'modules', label: `Modules (${modules.length})`, Icon: Layers },
    { id: 'extensions', label: `Extensions (${extensions.length})`, Icon: Puzzle },
    { id: 'health', label: `Health & Logs (${eventLogs.length})`, Icon: Activity },
  ];

  return (
    <div className="mos-container">
      {feedback && (
        <div className={`mos-toast ${feedback.type === 'success' ? 'is-success' : 'is-error'}`} role="status">
          {feedback.type === 'success' ? <CheckCircle2 size={17} /> : <XCircle size={17} />}
          {feedback.message}
        </div>
      )}

      <div className="mos-toolbar" style={{ borderBottom: '1px solid var(--border)', paddingBottom: '1.35rem', marginBottom: '1.5rem' }}>
        <div>
          <h1 style={{ fontSize: '1.85rem', fontWeight: 800, color: '#f8fafc', display: 'flex', alignItems: 'center', gap: '0.65rem', margin: 0, letterSpacing: '-0.025em' }}>
            <Sliders size={26} style={{ color: '#818cf8' }} /> Core Control Plane
          </h1>
          <p style={{ color: 'var(--text-muted)', fontSize: '0.9rem', margin: '0.35rem 0 0' }}>
            Quản trị động Modules, Extensions, khóa HMAC và giám sát luồng sự kiện Redis.
          </p>
        </div>

        <button onClick={fetchAllData} disabled={isRefreshing} className="mos-btn mos-btn-secondary">
          <RefreshCw size={14} className={isRefreshing ? 'animate-spin' : ''} /> Đồng bộ Lõi
        </button>
      </div>

      <div className="mos-stat-grid">
        <div className="mos-stat-card">
          <div className="mos-stat-icon" style={{ background: 'var(--accent-soft)', color: '#a5b4fc' }}>
            <Layers size={20} />
          </div>
          <div>
            <div className="mos-stat-label">Modules (Bật / Tổng)</div>
            <div className="mos-stat-value">{activeModules} / {modules.length}</div>
          </div>
        </div>
        <div className="mos-stat-card">
          <div className="mos-stat-icon" style={{ background: 'rgba(168, 85, 247, 0.15)', color: '#d8b4fe' }}>
            <Puzzle size={20} />
          </div>
          <div>
            <div className="mos-stat-label">Extensions (Bật / Tổng)</div>
            <div className="mos-stat-value">{activeExtensions} / {extensions.length}</div>
          </div>
        </div>
        <div className="mos-stat-card">
          <div className="mos-stat-icon" style={{ background: infraHealthy ? 'var(--success-soft)' : 'var(--warning-soft)', color: infraHealthy ? '#6ee7b7' : '#fcd34d' }}>
            <CheckCircle2 size={20} />
          </div>
          <div>
            <div className="mos-stat-label">Hạ tầng DB / Redis</div>
            <div className="mos-stat-value" style={{ fontSize: '1.05rem', color: infraHealthy ? '#6ee7b7' : '#fcd34d' }}>
              {infraHealthy ? 'Healthy' : 'Checking'}
            </div>
          </div>
        </div>
        <div className="mos-stat-card">
          <div className="mos-stat-icon" style={{ background: 'var(--info-soft)', color: '#7dd3fc' }}>
            <Activity size={20} />
          </div>
          <div>
            <div className="mos-stat-label">Event Bus Logs</div>
            <div className="mos-stat-value">{eventLogs.length}</div>
          </div>
        </div>
      </div>

      <div className="mos-tabs" role="tablist">
        {tabs.map(({ id, label, Icon }) => (
          <button
            key={id}
            role="tab"
            aria-selected={activeTab === id}
            onClick={() => setActiveTab(id)}
            className={`mos-tab ${activeTab === id ? 'is-active' : ''}`}
          >
            <Icon size={16} /> {label}
          </button>
        ))}
      </div>

      {activeTab === 'modules' && (
        <ModulesTab
          modules={modules}
          actionLoading={actionLoading}
          onAdd={() => setShowAddModuleModal(true)}
          onEdit={handleOpenEdit}
          onOpenCredentials={(mod) => { setCredentialsModule(mod); setIssuedSecret(null); }}
          onToggle={(id) => runAction(`mod-toggle-${id}`, async () => notifyChange((await api.put(`/admin/modules/${id}/toggle`)).message))}
          onSetHome={(id) => runAction(`mod-home-${id}`, async () => notifyChange((await api.put(`/admin/modules/${id}/set-home`)).message))}
          onUnsetHome={(id) => runAction(`mod-unhome-${id}`, async () => notifyChange((await api.put(`/admin/modules/${id}/unset-home`)).message))}
          onDelete={(id, name) => {
            if (!window.confirm(`Xóa vĩnh viễn module [${name}]?`)) return;
            runAction(`mod-del-${id}`, async () => notifyChange((await api.delete(`/admin/modules/${id}`)).message));
          }}
        />
      )}

      {activeTab === 'extensions' && (
        <ExtensionsTab
          extensions={extensions}
          actionLoading={actionLoading}
          onAdd={() => setShowAddExtModal(true)}
          onToggle={(id) => runAction(`ext-toggle-${id}`, async () => notifyChange((await api.put(`/admin/extensions/${id}/toggle`)).message))}
          onDelete={(id, name) => {
            if (!window.confirm(`Xóa tiện ích [${name}]?`)) return;
            runAction(`ext-del-${id}`, async () => notifyChange((await api.delete(`/admin/extensions/${id}`)).message));
          }}
        />
      )}

      {activeTab === 'health' && <HealthTab healthStatus={healthStatus} eventLogs={eventLogs} />}

      {showAddModuleModal && (
        <ModuleFormModal
          mode="add"
          form={moduleForm}
          setForm={setModuleForm}
          loading={actionLoading === 'create-module'}
          onGenerateSecret={generateRandomSecret}
          onSubmit={handleCreateModule}
          onClose={() => setShowAddModuleModal(false)}
        />
      )}

      {editingModule && (
        <ModuleFormModal
          mode="edit"
          form={editModuleForm}
          setForm={setEditModuleForm}
          loading={actionLoading === `edit-mod-${editingModule.id}`}
          onGenerateSecret={generateRandomSecret}
          onSubmit={handleUpdateModule}
          onClose={() => setEditingModule(null)}
        />
      )}

      {showAddExtModal && (
        <ExtensionFormModal
          form={extForm}
          setForm={setExtForm}
          loading={actionLoading === 'create-ext'}
          onSubmit={handleCreateExtension}
          onClose={() => setShowAddExtModal(false)}
        />
      )}

      {credentialsModule && (
        <CredentialsModal
          module={credentialsModule}
          issuedSecret={issuedSecret}
          copiedField={copiedField}
          rotating={actionLoading === `rotate-mod-${credentialsModule.id}`}
          onCopy={copyToClipboard}
          onRotate={handleRotateSecret}
          onClose={() => { setCredentialsModule(null); setIssuedSecret(null); }}
        />
      )}
    </div>
  );
}
