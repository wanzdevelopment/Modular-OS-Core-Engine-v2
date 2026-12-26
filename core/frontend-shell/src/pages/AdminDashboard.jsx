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
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', minHeight: '75vh', padding: '2rem' }}>
        <div style={{
          maxWidth: '520px',
          background: 'rgba(23, 23, 37, 0.95)',
          border: '1px solid rgba(239, 68, 68, 0.35)',
          borderRadius: '20px',
          padding: '2.5rem',
          textAlign: 'center',
        }}>
          <div style={{ display: 'inline-flex', padding: '16px', borderRadius: '50%', background: 'rgba(239, 68, 68, 0.1)', color: '#ef4444', marginBottom: '1rem' }}>
            <ShieldAlert size={48} />
          </div>
          <h2 style={{ fontSize: '1.5rem', fontWeight: '800', color: '#fca5a5', marginBottom: '0.75rem' }}>
            Truy Cập Bị Từ Chối (403 Forbidden)
          </h2>
          <p style={{ color: '#94a3b8', fontSize: '0.95rem', lineHeight: '1.6', marginBottom: '1.5rem' }}>
            Khu vực Quản trị Hạt nhân yêu cầu quyền <strong>super_admin</strong>. Hiện tại: {user ? `${user.email} (${user.globalRole})` : 'Chưa đăng nhập'}.
          </p>
          <button
            onClick={() => CoreAuth.requireLogin()}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '0.5rem',
              padding: '0.75rem 1.75rem',
              background: '#4f46e5',
              color: '#fff',
              border: 'none',
              borderRadius: '8px',
              fontWeight: '700',
              cursor: 'pointer',
            }}
          >
            <ShieldCheck size={18} /> Đăng nhập Super Admin
          </button>
        </div>
      </div>
    );
  }

  const tabs = [
    { id: 'modules', label: `Quản Lý Modules (${modules.length})`, Icon: Layers },
    { id: 'extensions', label: `Tiện Ích Lõi (${extensions.length})`, Icon: Puzzle },
    { id: 'health', label: `Health & Event Bus (${eventLogs.length})`, Icon: Activity },
  ];

  return (
    <div style={{ maxWidth: '1240px', margin: '0 auto', padding: '2.5rem 1.5rem' }}>
      {feedback && (
        <div style={{
          position: 'fixed',
          top: '80px',
          right: '24px',
          zIndex: 9999,
          background: feedback.type === 'success' ? '#065f46' : '#991b1b',
          color: '#fff',
          padding: '0.75rem 1.25rem',
          borderRadius: '10px',
          boxShadow: '0 10px 25px rgba(0,0,0,0.5)',
          display: 'flex',
          alignItems: 'center',
          gap: '0.5rem',
          fontSize: '0.875rem',
          fontWeight: '600',
        }}>
          {feedback.type === 'success' ? <CheckCircle2 size={18} /> : <XCircle size={18} />}
          {feedback.message}
        </div>
      )}

      <div style={{
        display: 'flex',
        justifyContent: 'space-between',
        alignItems: 'center',
        marginBottom: '2rem',
        borderBottom: '1px solid rgba(255, 255, 255, 0.08)',
        paddingBottom: '1.5rem',
        flexWrap: 'wrap',
        gap: '1rem',
      }}>
        <div>
          <h1 style={{ fontSize: '2rem', fontWeight: '800', color: '#f8fafc', display: 'flex', alignItems: 'center', gap: '0.75rem', margin: 0 }}>
            <Sliders size={28} style={{ color: '#6366f1' }} /> Bảng Quản Trị Hạt Nhân
          </h1>
          <p style={{ color: '#94a3b8', fontSize: '0.9rem', margin: '0.35rem 0 0' }}>
            Quản trị động Modules, Extensions, cấu hình Trang chủ và giám sát Event Bus.
          </p>
        </div>

        <button
          onClick={fetchAllData}
          disabled={isRefreshing}
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: '0.5rem',
            padding: '0.55rem 1rem',
            background: 'rgba(30, 41, 59, 0.8)',
            border: '1px solid rgba(255, 255, 255, 0.1)',
            borderRadius: '8px',
            color: '#cbd5e1',
            fontSize: '0.85rem',
            fontWeight: '600',
            cursor: 'pointer',
          }}
        >
          <RefreshCw size={14} className={isRefreshing ? 'animate-spin' : ''} /> Đồng bộ Lõi
        </button>
      </div>

      <div style={{ display: 'flex', gap: '0.75rem', marginBottom: '2rem', flexWrap: 'wrap' }}>
        {tabs.map(({ id, label, Icon }) => (
          <button
            key={id}
            onClick={() => setActiveTab(id)}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '0.5rem',
              padding: '0.75rem 1.25rem',
              borderRadius: '10px',
              border: 'none',
              fontSize: '0.9rem',
              fontWeight: '700',
              cursor: 'pointer',
              background: activeTab === id ? '#4f46e5' : 'rgba(17, 24, 39, 0.6)',
              color: activeTab === id ? '#ffffff' : '#94a3b8',
            }}
          >
            <Icon size={18} /> {label}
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
