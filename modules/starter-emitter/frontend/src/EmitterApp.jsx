import React, { useState } from 'react';

export function EmitterApp() {
  const [sender, setSender] = useState('starter-emitter-ui');
  const [message, setMessage] = useState('Xin chào qua Anti-Mesh Event Bus v2!');
  const [status, setStatus] = useState(null);
  const [sending, setSending] = useState(false);

  const handleSubmit = async (e) => {
    e.preventDefault();
    setSending(true);
    setStatus(null);
    try {
      const res = await fetch('/api/modules/starter-emitter/emit', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sender, message }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.message || `HTTP ${res.status}`);
      }
      setStatus({ ok: true, text: 'Đã gửi sự kiện STARTER_MESSAGE_SENT qua BFF (HMAC + Nonce).' });
    } catch (err) {
      setStatus({ ok: false, text: `Lỗi: ${err.message}` });
    } finally {
      setSending(false);
    }
  };

  return (
    <div style={{ maxWidth: '640px', margin: '2rem auto', padding: '1.5rem' }}>
      <div style={{ background: '#0f172a', border: '1px solid rgba(99,102,241,0.35)', borderRadius: '16px', padding: '1.75rem' }}>
        <span style={{ fontSize: '0.75rem', fontWeight: 700, color: '#818cf8', textTransform: 'uppercase' }}>
          Anti-Mesh Demo • Emitter (No secret in browser)
        </span>
        <h1 style={{ margin: '0.4rem 0 0.5rem', fontSize: '1.5rem' }}>Starter Emitter</h1>
        <p style={{ margin: '0 0 1.25rem', color: '#94a3b8', fontSize: '0.9rem' }}>
          Trình duyệt gọi BFF riêng của module; BFF mới giữ <code>MODULE_SECRET</code> để ký HMAC-SHA256 + Nonce gửi về Core Gateway.
        </p>

        <form onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', gap: '0.9rem' }}>
          <label style={{ display: 'flex', flexDirection: 'column', gap: '0.35rem', fontSize: '0.85rem' }}>
            Người gửi
            <input
              type="text"
              value={sender}
              maxLength={80}
              onChange={(e) => setSender(e.target.value)}
              style={{ padding: '0.6rem 0.75rem', borderRadius: '8px', border: '1px solid rgba(255,255,255,0.12)', background: '#1e293b', color: '#f8fafc' }}
            />
          </label>
          <label style={{ display: 'flex', flexDirection: 'column', gap: '0.35rem', fontSize: '0.85rem' }}>
            Nội dung sự kiện
            <textarea
              required
              rows={3}
              maxLength={500}
              value={message}
              onChange={(e) => setMessage(e.target.value)}
              style={{ padding: '0.6rem 0.75rem', borderRadius: '8px', border: '1px solid rgba(255,255,255,0.12)', background: '#1e293b', color: '#f8fafc', resize: 'vertical' }}
            />
          </label>
          <button
            type="submit"
            disabled={sending}
            style={{ padding: '0.75rem', borderRadius: '8px', border: 'none', background: '#4f46e5', color: '#fff', fontWeight: 700, cursor: sending ? 'wait' : 'pointer' }}
          >
            {sending ? 'Đang gửi...' : 'Phát STARTER_MESSAGE_SENT'}
          </button>
        </form>

        {status && (
          <div style={{
            marginTop: '1rem',
            padding: '0.75rem 1rem',
            borderRadius: '8px',
            fontSize: '0.85rem',
            background: status.ok ? 'rgba(16,185,129,0.15)' : 'rgba(239,68,68,0.15)',
            color: status.ok ? '#34d399' : '#fca5a5',
            border: `1px solid ${status.ok ? 'rgba(16,185,129,0.35)' : 'rgba(239,68,68,0.35)'}`,
          }}>
            {status.text}
          </div>
        )}
      </div>
    </div>
  );
}
