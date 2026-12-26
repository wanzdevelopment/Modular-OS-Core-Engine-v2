import React, { useMemo, useState } from 'react';
import { Search, Server, Terminal } from 'lucide-react';

function StatusValue({ value, ok }) {
  return (
    <span className={`mos-status ${ok ? 'is-ok' : 'is-err'}`}>
      <span className="mos-status-dot" />
      {value}
    </span>
  );
}

export function HealthTab({ healthStatus, eventLogs }) {
  const [filter, setFilter] = useState('');

  const filteredLogs = useMemo(() => {
    const q = filter.trim().toLowerCase();
    if (!q) return eventLogs;
    return eventLogs.filter((log) =>
      String(log.event || '').toLowerCase().includes(q) ||
      String(log.source_module || '').toLowerCase().includes(q)
    );
  }, [eventLogs, filter]);

  return (
    <div className="mos-health-grid">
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
            <span className="mos-kv-key">PHP Runtime</span>
            <span className="mos-kv-val">{healthStatus?.php_version || '—'}</span>
          </div>
          <div className="mos-kv-row">
            <span className="mos-kv-key">MySQL</span>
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
            <Terminal size={14} style={{ color: 'var(--text-1)' }} />
            Event Bus Log
          </h3>

          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
            <div className="mos-search-box" style={{ width: '210px' }}>
              <Search size={13} className="mos-search-icon" />
              <input
                type="search"
                value={filter}
                onChange={(e) => setFilter(e.target.value)}
                placeholder="Filter event or source..."
                aria-label="Filter event logs"
                className="mos-input mos-input-icon"
                style={{ height: '26px', fontSize: '12px' }}
              />
            </div>
            <span className="mos-tag">{filteredLogs.length} / {eventLogs.length}</span>
          </div>
        </div>

        <div className="mos-terminal">
          {filteredLogs.length === 0 ? (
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
          )}
        </div>
      </div>
    </div>
  );
}
