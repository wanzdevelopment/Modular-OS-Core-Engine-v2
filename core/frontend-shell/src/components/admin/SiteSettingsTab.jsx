import React, { useEffect, useState } from 'react';
import { ArrowDown, ArrowUp, Plus, Save, Trash2 } from 'lucide-react';

export function SiteSettingsTab({ site, modules, loading, onSave }) {
  const [form, setForm] = useState({
    site_name: site?.site_name || 'ModularOS',
    site_tagline: site?.site_tagline || '',
    maintenance_mode: Boolean(site?.maintenance_mode),
    public_nav: Array.isArray(site?.public_nav) ? site.public_nav : [],
  });

  useEffect(() => {
    setForm({
      site_name: site?.site_name || 'ModularOS',
      site_tagline: site?.site_tagline || '',
      maintenance_mode: Boolean(site?.maintenance_mode),
      public_nav: Array.isArray(site?.public_nav) ? site.public_nav : [],
    });
  }, [site]);

  const activeModules = modules.filter((m) => m.is_active);

  const addNavItem = () => {
    const first = activeModules[0];
    setForm((prev) => ({
      ...prev,
      public_nav: [...prev.public_nav, { label: first?.name || 'Module', module_id: first?.module_id || '' }],
    }));
  };

  const updateNavItem = (idx, patch) => {
    setForm((prev) => ({
      ...prev,
      public_nav: prev.public_nav.map((item, i) => (i === idx ? { ...item, ...patch } : item)),
    }));
  };

  const removeNavItem = (idx) => {
    setForm((prev) => ({
      ...prev,
      public_nav: prev.public_nav.filter((_, i) => i !== idx),
    }));
  };

  const moveNavItem = (idx, dir) => {
    setForm((prev) => {
      const next = [...prev.public_nav];
      const swap = idx + dir;
      if (swap < 0 || swap >= next.length) return prev;
      [next[idx], next[swap]] = [next[swap], next[idx]];
      return { ...prev, public_nav: next };
    });
  };

  const handleSubmit = (e) => {
    e.preventDefault();
    onSave({
      ...form,
      public_nav: form.public_nav.filter((item) => item.label.trim() && item.module_id),
    });
  };

  return (
    <form onSubmit={handleSubmit} className="mos-health-grid">
      <div className="mos-panel">
        <div className="mos-panel-head">
          <h3 className="mos-panel-title">Site Identity &amp; Access</h3>
        </div>
        <div className="mos-modal-body">
          <div>
            <label className="mos-label">Site Name</label>
            <input
              type="text"
              required
              maxLength={80}
              value={form.site_name}
              onChange={(e) => setForm({ ...form, site_name: e.target.value })}
              className="mos-input"
            />
          </div>

          <div>
            <label className="mos-label">Tagline / Maintenance Message</label>
            <input
              type="text"
              maxLength={160}
              value={form.site_tagline}
              onChange={(e) => setForm({ ...form, site_tagline: e.target.value })}
              className="mos-input"
            />
          </div>

          <label style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '12.5px', color: 'var(--text-1)', cursor: 'pointer' }}>
            <input
              type="checkbox"
              checked={form.maintenance_mode}
              onChange={(e) => setForm({ ...form, maintenance_mode: e.target.checked })}
            />
            Enable maintenance mode (admins keep full access)
          </label>
        </div>
        <div className="mos-modal-foot">
          <button type="submit" disabled={loading} className="mos-btn mos-btn-primary">
            <Save size={13} /> {loading ? 'Saving...' : 'Save Settings'}
          </button>
        </div>
      </div>

      <div className="mos-panel">
        <div className="mos-panel-head">
          <h3 className="mos-panel-title">Public Navigation</h3>
          <button type="button" onClick={addNavItem} disabled={activeModules.length === 0 || form.public_nav.length >= 12} className="mos-btn mos-btn-secondary mos-btn-sm">
            <Plus size={12} /> Add Link
          </button>
        </div>

        <div className="mos-modal-body">
          {form.public_nav.length === 0 ? (
            <div style={{ padding: '16px 0', fontSize: '12px', color: 'var(--text-2)' }}>
              No public navigation items. Modules render full-bleed; configured links are exposed in <code>site.public_nav</code> via <code>GET /api/core/bootstrap</code> for modules to render their own navigation.
            </div>
          ) : (
            form.public_nav.map((item, idx) => (
              <div key={idx} style={{ display: 'grid', gridTemplateColumns: '1fr 1fr auto', gap: '8px', alignItems: 'center' }}>
                <input
                  type="text"
                  required
                  maxLength={40}
                  placeholder="Label"
                  value={item.label}
                  onChange={(e) => updateNavItem(idx, { label: e.target.value })}
                  className="mos-input"
                />
                <select
                  value={item.module_id}
                  onChange={(e) => updateNavItem(idx, { module_id: e.target.value })}
                  className="mos-select mos-mono"
                >
                  {activeModules.map((m) => (
                    <option key={m.module_id} value={m.module_id}>{m.module_id}</option>
                  ))}
                </select>
                <div style={{ display: 'inline-flex', gap: '2px' }}>
                  <button type="button" onClick={() => moveNavItem(idx, -1)} disabled={idx === 0} className="mos-btn mos-btn-ghost mos-btn-icon" aria-label="Move up">
                    <ArrowUp size={13} />
                  </button>
                  <button type="button" onClick={() => moveNavItem(idx, 1)} disabled={idx === form.public_nav.length - 1} className="mos-btn mos-btn-ghost mos-btn-icon" aria-label="Move down">
                    <ArrowDown size={13} />
                  </button>
                  <button type="button" onClick={() => removeNavItem(idx)} className="mos-btn mos-btn-ghost mos-btn-icon" aria-label="Remove link">
                    <Trash2 size={13} />
                  </button>
                </div>
              </div>
            ))
          )}
        </div>
      </div>
    </form>
  );
}
