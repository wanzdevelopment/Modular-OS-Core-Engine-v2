import React, { useMemo, useState } from 'react';
import { Activity, RefreshCw, Search, Server, ShieldCheck, Terminal } from 'lucide-react';

function StatusValue({ value, ok, tone }) {
  const cls = tone || (ok ? 'is-ok' : 'is-err');
  return (
    <span className={`mos-status ${cls}`}>
      <span className="mos-status-dot" />
      {value}
    </span>
  );
}

const PROBE_TONE = {
  healthy: 'is-ok',
  unhealthy: 'is-err',
  static: 'is-muted',
  disabled: 'is-muted',
};

export function HealthTab({ healthStatus, eventLogs, moduleHealth = [], auditLogs = [], onProbeHealth }) {
  const [filter, setFilter] = useState('');
  const [logMode, setLogMode] = useState('events');

  const filteredLogs = useMemo(() => {
    const q = filter.trim().toLowerCase();
    if (!q) return eventLogs;
    return eventLogs.filter((log) =>
      String(log.event || '').toLowerCase().includes(q) ||
      String(log.source_module || '').toLowerCase().includes(q)
    );
  }, [eventLogs, filter]);

  const filteredAudits = useMemo(() => {
    const q = filter.trim().toLowerCase();
    if (!q) return auditLogs;
    return auditLogs.filter((log) =>
      String(log.action || '').toLowerCase().includes(q) ||
      String(log.target_id || '').toLowerCase().includes(q) ||
      String(log.actor_email || '').toLowerCase().includes(q)
    );
  }, [auditLogs, filter]);

  return (
    <div className="mos-health-grid">
      <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
        <div className="mos-panel">
          <div className="mos-panel-head">
            <h3 className="mos-panel-title">
              <Server size={14} style={{ color: 'var(--text-1)' }} />
              System Runtime
            </h3>
          </div>
          <div className="mos-kv-list">
            <div className="mos-kv-row">
              <span className="mos-kv-key">Kernel</span>
              <StatusValue value={healthStatus?.kernel || 'unknown'} ok={healthStatus?.kernel === 'healthy'} />
            </div>
            <div className="mos-kv-row">
              <span className="mos-kv-key">Node.js Runtime</span>
              <span className="mos-kv-val">{healthStatus?.node_version || '—'}</span>
            </div>
            <div className="mos-kv-row">
              <span className="mos-kv-key">{healthStatus?.database_driver ? healthStatus.database_driver.toUpperCase() : 'Database'}</span>
              <StatusValue value={healthStatus?.database || 'checking'} ok={healthStatus?.database === 'connected'} />
            </div>
            <div className="mos-kv-row">
              <span className="mos-kv-key">Redis Broker</span>
              <StatusValue value={healthStatus?.redis || 'checking'} ok={healthStatus?.redis === 'connected'} />
            </div>
            <div className="mos-kv-row">
              <span className="mos-kv-key">Last Probe</span>
              <span className="mos-kv-val">
                {healthStatus?.timestamp ? new Date(healthStatus.timestamp).toLocaleTimeString() : '—'}
              </span>
            </div>
          </div>
        </div>

        <div className="mos-panel">
          <div className="mos-panel-head">
            <h3 className="mos-panel-title">
              <Activity size={14} style={{ color: 'var(--text-1)' }} />
              Module Health Probes
            </h3>
            {onProbeHealth && (
              <button type="button" onClick={onProbeHealth} className="mos-btn mos-btn-ghost mos-btn-sm">
                <RefreshCw size={12} /> Probe
              </button>
            )}
          </div>
          <div className="mos-kv-list">
            {moduleHealth.length === 0 ? (
              <div style={{ padding: '14px', fontSize: '12px', color: 'var(--text-2)' }}>
                No module probes recorded yet.
              </div>
            ) : (
              moduleHealth.map((m) => (
                <div key={m.module_id} className="mos-kv-row" title={m.error || m.health_url || 'Static frontend module'}>
                  <code style={{ fontSize: '11.5px', color: 'var(--text-0)' }}>{m.module_id}</code>
                  <div style={{ display: 'inline-flex', alignItems: 'center', gap: '8px' }}>
                    {typeof m.latency_ms === 'number' && (
                      <span className="mos-mono" style={{ fontSize: '11px', color: 'var(--text-2)' }}>
                        {m.latency_ms}ms
                      </span>
                    )}
                    <StatusValue value={m.status} tone={PROBE_TONE[m.status] || 'is-muted'} />
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      </div>

      <div className="mos-panel">
        <div className="mos-panel-head">
          <div style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
            <button
              type="button"
              onClick={() => setLogMode('events')}
              className={`mos-btn mos-btn-sm ${logMode === 'events' ? 'mos-btn-secondary' : 'mos-btn-ghost'}`}
            >
              <Terminal size={12} /> Events ({eventLogs.length})
            </button>
            <button
              type="button"
              onClick={() => setLogMode('audit')}
              className={`mos-btn mos-btn-sm ${logMode === 'audit' ? 'mos-btn-secondary' : 'mos-btn-ghost'}`}
            >
              <ShieldCheck size={12} /> Audit ({auditLogs.length})
            </button>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
            <div className="mos-search-box" style={{ width: '210px' }}>
              <Search size={13} className="mos-search-icon" />
              <input
                type="search"
                value={filter}
                onChange={(e) => setFilter(e.target.value)}
                placeholder={logMode === 'events' ? 'Filter event or source...' : 'Filter action, target, actor...'}
                aria-label="Filter logs"
                className="mos-input mos-input-icon"
                style={{ height: '26px', fontSize: '12px' }}
              />
            </div>
            <span className="mos-tag">
              {logMode === 'events'
                ? `${filteredLogs.length} / ${eventLogs.length}`
                : `${filteredAudits.length} / ${auditLogs.length}`}
            </span>
          </div>
        </div>

        <div className="mos-terminal">
          {logMode === 'events' ? (
            filteredLogs.length === 0 ? (
              <div style={{ padding: '28px 14px', textAlign: 'center', color: 'var(--text-2)' }}>
                {eventLogs.length === 0 ? 'No events recorded in Redis history.' : 'No events match filter.'}
              </div>
            ) : (
              filteredLogs.map((log) => (
                <div key={log.id} className="mos-log-row">
                  <div className="mos-log-head">
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                      <span className="mos-tag mos-tag-accent">{log.event}</span>
                      <span style={{ color: 'var(--text-1)', fontSize: '11.5px' }}>src={log.source_module}</span>
                      {log.scope && <span className="mos-tag">{log.scope}</span>}
                    </div>
                    <span style={{ color: 'var(--text-2)', fontSize: '11px' }}>
                      {new Date(log.timestamp).toLocaleTimeString()}
                    </span>
                  </div>
                  <pre className="mos-code">{JSON.stringify(log.payload, null, 2)}</pre>
                </div>
              ))
            )
          ) : filteredAudits.length === 0 ? (
            <div style={{ padding: '28px 14px', textAlign: 'center', color: 'var(--text-2)' }}>
              {auditLogs.length === 0 ? 'No admin audit events recorded yet.' : 'No audit entries match filter.'}
            </div>
          ) : (
            filteredAudits.map((log) => (
              <div key={log.id} className="mos-log-row">
                <div className="mos-log-head">
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                    <span className="mos-tag mos-tag-accent">{log.action}</span>
                    <span className="mos-mono" style={{ color: 'var(--text-0)', fontSize: '11.5px' }}>
                      {log.target_type}:{log.target_id}
                    </span>
                    <span style={{ color: 'var(--text-2)', fontSize: '11.5px' }}>
                      {log.actor_email || 'system'}
                    </span>
                  </div>
                  <span style={{ color: 'var(--text-2)', fontSize: '11px' }}>
                    {new Date(log.created_at).toLocaleString()}
                  </span>
                </div>
                {log.metadata && (
                  <pre className="mos-code">{JSON.stringify(log.metadata, null, 2)}</pre>
                )}
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
