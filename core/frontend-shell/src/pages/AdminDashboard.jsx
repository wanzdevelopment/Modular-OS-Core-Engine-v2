import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { CoreAuth, CoreBridge } from '@modular-os/bridge';
import { Activity, CheckCircle2, Globe, Layers, Puzzle, RefreshCw, Users, XCircle } from 'lucide-react';
import { api } from '../api/apiClient';
import { ModulesTab } from '../components/admin/ModulesTab';
import { ExtensionsTab } from '../components/admin/ExtensionsTab';
import { UsersTab } from '../components/admin/UsersTab';
import { SiteSettingsTab } from '../components/admin/SiteSettingsTab';
import { HealthTab } from '../components/admin/HealthTab';
import { CredentialsModal, ExtensionFormModal, ImportManifestModal, ModuleFormModal, UserFormModal } from '../components/admin/AdminModals';

const EMPTY_MODULE_FORM = {
  module_id: '',
  name: '',
  frontend_type: 'iframe',
  remote_entry_url: '',
  backend_url: '',
  health_url: '',
  secret_key: '',
  allowed_events_text: '',
  requires_auth: false,
  is_default_home: false,
};

function parseAllowedEvents(text) {
  const trimmed = (text || '').trim();
  if (!trimmed) return null;
  const list = trimmed.split(',').map((s) => s.trim()).filter(Boolean);
  return list.length > 0 ? list : null;
}

const EMPTY_USER_FORM = {
  email: '',
  display_name: '',
  global_role: 'user',
  status: 'active',
  password: '',
};

const VALID_TABS = new Set(['modules', 'extensions', 'users', 'site', 'health']);

function generateRandomSecret() {
  const arr = new Uint8Array(24);
  crypto.getRandomValues(arr);
  return 'mos_' + Array.from(arr, (b) => b.toString(16).padStart(2, '0')).join('');
}

export function AdminDashboard({ onRefresh: onGlobalRefresh }) {
  const [searchParams, setSearchParams] = useSearchParams();
  const paramTab = searchParams.get('tab');

  const setActiveTab = (tab) => {
    setSearchParams({ tab }, { replace: true });
  };

  const [user, setUser] = useState(CoreAuth.getUser());
  const [modules, setModules] = useState([]);
  const [extensions, setExtensions] = useState([]);
  const [users, setUsers] = useState([]);
  const [siteSettings, setSiteSettings] = useState(null);
  const [healthStatus, setHealthStatus] = useState(null);
  const [moduleHealth, setModuleHealth] = useState([]);
  const [eventLogs, setEventLogs] = useState([]);
  const [auditLogs, setAuditLogs] = useState([]);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [actionLoading, setActionLoading] = useState(null);
  const [feedback, setFeedback] = useState(null);
  const feedbackTimerRef = useRef(null);

  const showFeedback = useCallback((type, message, ms = 4000) => {
    if (feedbackTimerRef.current) clearTimeout(feedbackTimerRef.current);
    setFeedback({ type, message });
    feedbackTimerRef.current = setTimeout(() => {
      setFeedback(null);
      feedbackTimerRef.current = null;
    }, ms);
  }, []);

  useEffect(() => () => {
    if (feedbackTimerRef.current) clearTimeout(feedbackTimerRef.current);
  }, []);

  const [showAddModuleModal, setShowAddModuleModal] = useState(false);
  const [showImportModal, setShowImportModal] = useState(false);
  const [showAddExtModal, setShowAddExtModal] = useState(false);
  const [showAddUserModal, setShowAddUserModal] = useState(false);
  const [editingUser, setEditingUser] = useState(null);
  const [editingModule, setEditingModule] = useState(null);
  const [credentialsModule, setCredentialsModule] = useState(null);
  const [issuedSecret, setIssuedSecret] = useState(null);
  const [copiedField, setCopiedField] = useState(null);

  const [moduleForm, setModuleForm] = useState(EMPTY_MODULE_FORM);
  const [editModuleForm, setEditModuleForm] = useState(EMPTY_MODULE_FORM);
  const [extForm, setExtForm] = useState({ identifier: '', name: '', slot: '', entry_url: '' });
  const [userForm, setUserForm] = useState(EMPTY_USER_FORM);
  const [editUserForm, setEditUserForm] = useState(EMPTY_USER_FORM);

  useEffect(() => {
    const onAuth = () => setUser(CoreAuth.getUser());
    window.addEventListener('MODULAR_OS_AUTH_CHANGED', onAuth);
    return () => window.removeEventListener('MODULAR_OS_AUTH_CHANGED', onAuth);
  }, []);

  const isSuperAdmin = user?.globalRole === 'super_admin';
  const isOperator = isSuperAdmin || user?.globalRole === 'admin';
  const activeTab = isSuperAdmin ? (VALID_TABS.has(paramTab) ? paramTab : 'modules') : 'health';

  const fetchAllData = useCallback(async () => {
    setIsRefreshing(true);
    try {
      const [hData, logData, probeData, auditData] = await Promise.all([
        api.get('/health'),
        api.get('/admin/event-bus/logs'),
        api.get('/admin/modules/health').catch(() => ({ modules: [] })),
        api.get('/admin/audit-logs').catch(() => ({ logs: [] })),
      ]);
      setHealthStatus(hData.checks);
      setEventLogs(logData.logs || []);
      setModuleHealth(probeData.modules || []);
      setAuditLogs(auditData.logs || []);

      if (isSuperAdmin) {
        const [modData, extData, userData, siteData] = await Promise.all([
          api.get('/admin/modules'),
          api.get('/admin/extensions'),
          api.get('/admin/users').catch(() => ({ users: [] })),
          api.get('/admin/site-settings').catch(() => ({ site: null })),
        ]);
        setModules(modData.modules || []);
        setExtensions(extData.extensions || []);
        setUsers(userData.users || []);
        setSiteSettings(siteData.site || null);
      }
    } catch (e) {
      setFeedback({ type: 'error', message: 'Core API error: ' + e.message });
    } finally {
      setIsRefreshing(false);
    }
  }, [isSuperAdmin]);

  useEffect(() => {
    if (!isOperator) return;
    fetchAllData();
    const events = [
      'MODULE_REGISTERED',
      'MODULE_UPDATED',
      'MODULE_DELETED',
      'MODULE_STATUS_CHANGED',
      'MODULE_HOME_CHANGED',
      'EXTENSION_REGISTERED',
      'EXTENSION_STATUS_CHANGED',
      'EXTENSION_DELETED',
      'STARTER_MESSAGE_SENT',
      'USER_PROFILE_UPDATED',
    ];
    const unsubs = events.map((ev) => CoreBridge.on(ev, fetchAllData));
    return () => unsubs.forEach((fn) => fn());
  }, [isOperator, fetchAllData]);

  useEffect(() => {
    if (!isOperator || activeTab !== 'health') return;
    const timer = setInterval(fetchAllData, 15000);
    return () => clearInterval(timer);
  }, [isOperator, activeTab, fetchAllData]);

  const notifyChange = (message) => {
    showFeedback('success', message, 4000);
    fetchAllData();
    onGlobalRefresh?.();
  };

  const runAction = async (key, fn) => {
    setActionLoading(key);
    try {
      await fn();
    } catch (err) {
      showFeedback('error', err.message, 5000);
    } finally {
      setActionLoading(null);
    }
  };

  const copyToClipboard = (text, fieldName) => {
    if (!text) return;
    navigator.clipboard?.writeText(text)?.catch(() => {});
    setCopiedField(fieldName);
    setTimeout(() => setCopiedField(null), 2000);
  };

  const handleCreateModule = (e) => {
    e.preventDefault();
    runAction('create-module', async () => {
      const payload = { ...moduleForm, allowed_events: parseAllowedEvents(moduleForm.allowed_events_text) };
      delete payload.allowed_events_text;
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
      backend_url: mod.backend_url || '',
      health_url: mod.health_url || '',
      secret_key: '',
      allowed_events_text: Array.isArray(mod.allowed_events) ? mod.allowed_events.join(', ') : '',
      requires_auth: Boolean(mod.requires_auth),
      is_default_home: Boolean(mod.is_default_home),
    });
  };

  const handleImportManifest = (manifestObj) => {
    runAction('import-manifest', async () => {
      const res = await api.post('/admin/modules/import-manifest', manifestObj);
      notifyChange(res.message);
      setShowImportModal(false);
      if (res.module && res.issued_secret) {
        setCredentialsModule(res.module);
        setIssuedSecret(res.issued_secret);
      }
    });
  };

  const handleProbeHealth = () => {
    runAction('probe-health', async () => {
      const probeData = await api.get('/admin/modules/health');
      setModuleHealth(probeData.modules || []);
    });
  };

  const handleUpdateModule = (e) => {
    e.preventDefault();
    if (!editingModule) return;
    runAction(`edit-mod-${editingModule.id}`, async () => {
      const payload = { ...editModuleForm, allowed_events: parseAllowedEvents(editModuleForm.allowed_events_text) };
      delete payload.allowed_events_text;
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
    if (!window.confirm(`Rotate HMAC secret for [${mod.module_id}]? The previous secret will immediately become invalid.`)) return;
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
      const payload = { ...extForm, slot: extForm.slot || null, entry_url: extForm.entry_url || null };
      const res = await api.post('/admin/extensions', payload);
      notifyChange(res.message);
      setShowAddExtModal(false);
      setExtForm({ identifier: '', name: '', slot: '', entry_url: '' });
    });
  };

  const handleCreateUser = (e) => {
    e.preventDefault();
    runAction('create-user', async () => {
      const res = await api.post('/admin/users', userForm);
      notifyChange(res.message);
      setShowAddUserModal(false);
      setUserForm(EMPTY_USER_FORM);
    });
  };

  const handleOpenEditUser = (u) => {
    setEditingUser(u);
    setEditUserForm({
      email: u.email,
      display_name: u.display_name || '',
      global_role: u.global_role || 'user',
      status: u.status || 'active',
      password: '',
    });
  };

  const handleUpdateUser = (e) => {
    e.preventDefault();
    if (!editingUser) return;
    runAction(`edit-user-${editingUser.id}`, async () => {
      const payload = { ...editUserForm };
      delete payload.email;
      if (!payload.password) delete payload.password;
      const res = await api.put(`/admin/users/${editingUser.id}`, payload);
      notifyChange(res.message);
      setEditingUser(null);
    });
  };

  const handleSaveSiteSettings = (payload) => {
    runAction('save-site', async () => {
      const res = await api.put('/admin/site-settings', payload);
      setSiteSettings(res.site);
      notifyChange(res.message);
    });
  };

  if (!isOperator) {
    return (
      <div className="mos-workspace">
        <div className="mos-page-head">
          <div>
            <h1 className="mos-page-title">Control Plane</h1>
            <p className="mos-page-desc">Restricted kernel administration workspace.</p>
          </div>
        </div>

        <div className="mos-callout is-err">
          <div>
            <strong style={{ display: 'block', marginBottom: '4px' }}>403 — Operator privilege required</strong>
            <span style={{ color: 'var(--text-1)', fontSize: '12.5px' }}>
              Current session: <code>{user ? `${user.email} (${user.globalRole})` : 'unauthenticated'}</code>
            </span>
          </div>
          <button type="button" onClick={() => CoreAuth.requireLogin()} className="mos-btn mos-btn-primary mos-btn-sm">
            Sign In
          </button>
        </div>
      </div>
    );
  }

  const activeModules = modules.filter((m) => m.is_active).length;
  const activeExtensions = extensions.filter((e) => e.is_active).length;
  const dbOk = healthStatus?.database === 'connected';
  const redisOk = healthStatus?.redis === 'connected';

  return (
    <div className="mos-workspace">
      {feedback && (
        <div className={`mos-toast ${feedback.type === 'success' ? 'is-ok' : 'is-err'}`} role="status">
          {feedback.type === 'success' ? <CheckCircle2 size={15} style={{ color: 'var(--ok)' }} /> : <XCircle size={15} style={{ color: 'var(--err)' }} />}
          <span>{feedback.message}</span>
        </div>
      )}

      <div className="mos-page-head">
        <div>
          <h1 className="mos-page-title">Control Plane</h1>
          <p className="mos-page-desc">
            Manage satellite modules, core extensions, HMAC signing keys, and kernel event diagnostics.
          </p>
        </div>

        <button type="button" onClick={fetchAllData} disabled={isRefreshing} className="mos-btn mos-btn-secondary">
          <RefreshCw size={13} className={isRefreshing ? 'animate-spin' : ''} /> Sync
        </button>
      </div>

      <div className="mos-telemetry-bar">
        {isSuperAdmin && (
          <>
            <div className="mos-metric">
              <span className="mos-metric-label">Modules</span>
              <span className="mos-metric-value">{activeModules}/{modules.length}</span>
            </div>
            <div className="mos-metric">
              <span className="mos-metric-label">Extensions</span>
              <span className="mos-metric-value">{activeExtensions}/{extensions.length}</span>
            </div>
          </>
        )}
        <div className="mos-metric">
          <span className="mos-metric-label">{healthStatus?.database_driver ? healthStatus.database_driver.toUpperCase() : 'Database'}</span>
          <span className={`mos-status ${dbOk ? 'is-ok' : 'is-warn'}`}>
            <span className="mos-status-dot" />
            {healthStatus?.database || 'checking'}
          </span>
        </div>
        <div className="mos-metric">
          <span className="mos-metric-label">Redis</span>
          <span className={`mos-status ${redisOk ? 'is-ok' : 'is-warn'}`}>
            <span className="mos-status-dot" />
            {healthStatus?.redis || 'checking'}
          </span>
        </div>
        <div className="mos-metric">
          <span className="mos-metric-label">Event Log</span>
          <span className="mos-metric-value">{eventLogs.length}</span>
        </div>
      </div>

      <div className="mos-tabs" role="tablist">
        {isSuperAdmin && (
          <>
            <button type="button" role="tab" aria-selected={activeTab === 'modules'} onClick={() => setActiveTab('modules')} className={`mos-tab ${activeTab === 'modules' ? 'is-active' : ''}`}>
              <Layers size={14} /> Modules <span className="mos-tab-count">{modules.length}</span>
            </button>
            <button type="button" role="tab" aria-selected={activeTab === 'extensions'} onClick={() => setActiveTab('extensions')} className={`mos-tab ${activeTab === 'extensions' ? 'is-active' : ''}`}>
              <Puzzle size={14} /> Extensions <span className="mos-tab-count">{extensions.length}</span>
            </button>
            <button type="button" role="tab" aria-selected={activeTab === 'users'} onClick={() => setActiveTab('users')} className={`mos-tab ${activeTab === 'users' ? 'is-active' : ''}`}>
              <Users size={14} /> Users <span className="mos-tab-count">{users.length}</span>
            </button>
            <button type="button" role="tab" aria-selected={activeTab === 'site'} onClick={() => setActiveTab('site')} className={`mos-tab ${activeTab === 'site' ? 'is-active' : ''}`}>
              <Globe size={14} /> Site
            </button>
          </>
        )}
        <button type="button" role="tab" aria-selected={activeTab === 'health'} onClick={() => setActiveTab('health')} className={`mos-tab ${activeTab === 'health' ? 'is-active' : ''}`}>
          <Activity size={14} /> Health &amp; Logs <span className="mos-tab-count">{eventLogs.length}</span>
        </button>
      </div>

      {activeTab === 'modules' && (
        <ModulesTab
          modules={modules}
          actionLoading={actionLoading}
          onAdd={() => setShowAddModuleModal(true)}
          onImport={() => setShowImportModal(true)}
          onEdit={handleOpenEdit}
          onOpenCredentials={(mod) => { setCredentialsModule(mod); setIssuedSecret(null); }}
          onToggle={(id) => runAction(`mod-toggle-${id}`, async () => notifyChange((await api.put(`/admin/modules/${id}/toggle`)).message))}
          onSetHome={(id) => runAction(`mod-home-${id}`, async () => notifyChange((await api.put(`/admin/modules/${id}/set-home`)).message))}
          onUnsetHome={(id) => runAction(`mod-unhome-${id}`, async () => notifyChange((await api.put(`/admin/modules/${id}/unset-home`)).message))}
          onDelete={(id, name) => {
            if (!window.confirm(`Permanently remove module [${name}]?`)) return;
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
            if (!window.confirm(`Remove extension [${name}]?`)) return;
            runAction(`ext-del-${id}`, async () => notifyChange((await api.delete(`/admin/extensions/${id}`)).message));
          }}
        />
      )}

      {activeTab === 'users' && (
        <UsersTab
          users={users}
          currentUserId={user?.id}
          actionLoading={actionLoading}
          onAdd={() => setShowAddUserModal(true)}
          onEdit={handleOpenEditUser}
          onDelete={(u) => {
            if (!window.confirm(`Delete user [${u.email}]?`)) return;
            runAction(`user-del-${u.id}`, async () => notifyChange((await api.delete(`/admin/users/${u.id}`)).message));
          }}
        />
      )}

      {activeTab === 'site' && (
        <SiteSettingsTab
          site={siteSettings}
          modules={modules}
          loading={actionLoading === 'save-site'}
          onSave={handleSaveSiteSettings}
        />
      )}

      {activeTab === 'health' && (
        <HealthTab
          healthStatus={healthStatus}
          eventLogs={eventLogs}
          moduleHealth={moduleHealth}
          auditLogs={auditLogs}
          onProbeHealth={handleProbeHealth}
        />
      )}

      {showImportModal && (
        <ImportManifestModal
          loading={actionLoading === 'import-manifest'}
          onSubmit={handleImportManifest}
          onClose={() => setShowImportModal(false)}
        />
      )}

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

      {showAddUserModal && (
        <UserFormModal
          mode="add"
          form={userForm}
          setForm={setUserForm}
          loading={actionLoading === 'create-user'}
          onSubmit={handleCreateUser}
          onClose={() => setShowAddUserModal(false)}
        />
      )}

      {editingUser && (
        <UserFormModal
          mode="edit"
          form={editUserForm}
          setForm={setEditUserForm}
          loading={actionLoading === `edit-user-${editingUser.id}`}
          onSubmit={handleUpdateUser}
          onClose={() => setEditingUser(null)}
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
