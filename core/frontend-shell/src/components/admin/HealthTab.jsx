import React from 'react';
import { CheckCircle2, Clock, Radio, Server, XCircle } from 'lucide-react';

function StatusRow({ label, value, ok }) {
  return (
    <div style={{
      display: 'flex',
      justifyContent: 'space-between',
      alignItems: 'center',
      padding: '0.8rem 0.95rem',
      background: 'rgba(2, 6, 23, 0.5)',
      border: '1px solid var(--border)',
      borderRadius: '10px',
    }}>
      <span style={{ color: '#cbd5e1', fontSize: '0.84rem', fontWeight: 600 }}>{label}</span>
      <span style={{
        color: ok ? '#6ee7b7' : '#fca5a5',
        fontSize: '0.78rem',
        fontWeight: 700,
        display: 'inline-flex',
        alignItems: 'center',
        gap: '0.3rem',
      }}>
        {ok ? <CheckCircle2 size={14} /> : <XCircle size={14} />}
        {value}
      </span>
    </div>
  );
}

export function HealthTab({ healthStatus, eventLogs }) {
  return (
    <div className="mos-health-grid">
      <div className="mos-card" style={{ padding: '1.5rem' }}>
        <h3 style={{ fontSize: '1.05rem', fontWeight: 700, margin: '0 0 1.15rem', display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
          <Server size={18} style={{ color: '#818cf8' }} /> Trạng Thái Lõi Hạ Tầng
        </h3>
        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
          <StatusRow label="Laravel 11 Octane" value={healthStatus?.kernel || 'Online'} ok={true} />
          <StatusRow label="MySQL 8.0" value={healthStatus?.database || 'Đang kiểm tra...'} ok={healthStatus?.database === 'connected'} />
          <StatusRow label="Redis 7 Broker" value={healthStatus?.redis || 'Đang kiểm tra...'} ok={healthStatus?.redis === 'connected'} />
        </div>
      </div>

      <div className="mos-card" style={{ padding: '1.5rem' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1.15rem', gap: '0.75rem', flexWrap: 'wrap' }}>
          <h3 style={{ fontSize: '1.05rem', fontWeight: 700, margin: 0, display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
            <Radio size={18} className="animate-pulse" style={{ color: '#10b981' }} /> Redis Event Bus Logs
          </h3>
          <span className="mos-badge mos-badge-success">SSE + Polling 15s</span>
        </div>

        <div style={{ maxHeight: '420px', overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: '0.75rem', paddingRight: '0.25rem' }}>
          {eventLogs.length === 0 ? (
            <div style={{ padding: '2.5rem', textAlign: 'center', color: 'var(--text-dim)', fontSize: '0.86rem' }}>
              Chưa có sự kiện nào được ghi nhận trên Redis Event Bus.
            </div>
          ) : (
            eventLogs.map((log) => (
              <div key={log.id} style={{
                background: 'rgba(2, 6, 23, 0.55)',
                border: '1px solid var(--border)',
                borderRadius: '10px',
                padding: '0.85rem 1rem',
                fontSize: '0.82rem',
              }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.35rem', gap: '0.5rem', flexWrap: 'wrap' }}>
                  <span className="mos-badge mos-badge-federation">{log.event}</span>
                  <span style={{ fontSize: '0.7rem', color: 'var(--text-dim)', display: 'inline-flex', alignItems: 'center', gap: '0.25rem' }}>
                    <Clock size={12} /> {new Date(log.timestamp).toLocaleTimeString()}
                  </span>
                </div>
                <div style={{ fontSize: '0.74rem', color: 'var(--text-muted)', marginBottom: '0.45rem' }}>
                  Nguồn phát: <code style={{ color: '#e2e8f0' }}>{log.source_module}</code>
                </div>
                <pre className="mos-code-block">{JSON.stringify(log.payload, null, 2)}</pre>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
