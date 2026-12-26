import React from 'react';
import { CheckCircle2, Clock, Radio, Server, XCircle } from 'lucide-react';
import { adminStyles as s } from './adminStyles';

function StatusRow({ label, value, ok }) {
  return (
    <div style={{
      display: 'flex',
      justifyContent: 'space-between',
      alignItems: 'center',
      padding: '0.75rem',
      background: 'rgba(15, 23, 42, 0.6)',
      borderRadius: '8px',
    }}>
      <span style={{ color: '#cbd5e1', fontSize: '0.85rem' }}>{label}</span>
      <span style={{
        color: ok ? '#34d399' : '#f87171',
        fontSize: '0.8rem',
        fontWeight: '700',
        display: 'flex',
        alignItems: 'center',
        gap: '0.25rem',
      }}>
        {ok ? <CheckCircle2 size={14} /> : <XCircle size={14} />}
        {value}
      </span>
    </div>
  );
}

export function HealthTab({ healthStatus, eventLogs }) {
  return (
    <div style={{ display: 'grid', gridTemplateColumns: '1fr 2fr', gap: '1.5rem' }}>
      <div style={{ ...s.card, padding: '1.75rem' }}>
        <h3 style={{ fontSize: '1.1rem', fontWeight: '700', margin: '0 0 1.25rem', display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
          <Server size={20} style={{ color: '#6366f1' }} /> Trạng Thái Lõi Hạ Tầng
        </h3>
        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.85rem' }}>
          <StatusRow label="Laravel 11 Microkernel" value={healthStatus?.kernel || 'Online'} ok={true} />
          <StatusRow label="MySQL 8.0 Hạt Nhân" value={healthStatus?.database || 'Kiểm tra...'} ok={healthStatus?.database === 'connected'} />
          <StatusRow label="Redis 7 Event Broker" value={healthStatus?.redis || 'Kiểm tra...'} ok={healthStatus?.redis === 'connected'} />
        </div>
      </div>

      <div style={{ ...s.card, padding: '1.75rem' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1.25rem' }}>
          <h3 style={{ fontSize: '1.1rem', fontWeight: '700', margin: 0, display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
            <Radio size={20} className="animate-pulse" style={{ color: '#10b981' }} /> Redis Event Bus Logs
          </h3>
          <span style={{ fontSize: '0.75rem', color: '#94a3b8' }}>SSE + polling 15s</span>
        </div>

        <div style={{ maxHeight: '400px', overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
          {eventLogs.length === 0 ? (
            <div style={{ padding: '2rem', textAlign: 'center', color: '#64748b' }}>
              Chưa có sự kiện nào được ghi nhận trên Redis Event Bus.
            </div>
          ) : (
            eventLogs.map((log) => (
              <div key={log.id} style={{
                background: 'rgba(15, 23, 42, 0.8)',
                border: '1px solid rgba(255, 255, 255, 0.05)',
                borderRadius: '8px',
                padding: '0.75rem 1rem',
                fontSize: '0.825rem',
              }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.35rem' }}>
                  <span style={{ fontWeight: '700', color: '#818cf8', fontFamily: 'monospace' }}>{log.event}</span>
                  <span style={{ fontSize: '0.7rem', color: '#64748b', display: 'flex', alignItems: 'center', gap: '0.25rem' }}>
                    <Clock size={12} /> {new Date(log.timestamp).toLocaleTimeString()}
                  </span>
                </div>
                <div style={{ fontSize: '0.75rem', color: '#94a3b8', marginBottom: '0.35rem' }}>
                  Nguồn phát: <code style={{ color: '#cbd5e1' }}>{log.source_module}</code>
                </div>
                <pre style={{
                  margin: 0,
                  padding: '0.5rem',
                  background: 'rgba(3, 7, 18, 0.7)',
                  borderRadius: '4px',
                  color: '#a7f3d0',
                  fontFamily: 'monospace',
                  fontSize: '0.725rem',
                  overflowX: 'auto',
                }}>
                  {JSON.stringify(log.payload, null, 2)}
                </pre>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
