import React, { useState } from 'react';

const PRESETS = [
  'Xin chào qua Anti-Mesh Event Bus v2!',
  'Kiểm thử HMAC-SHA256 + Nonce từ BFF server.',
  'Cập nhật trạng thái thời gian thực tới mọi client SSE.',
];

const PIPELINE = ['UI', 'BFF (HMAC+Nonce)', 'Gatekeeper', 'Redis Pub/Sub', 'SSE'];

export function EmitterApp() {
  const [sender, setSender] = useState('starter-emitter-ui');
  const [message, setMessage] = useState(PRESETS[0]);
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
      if (!res.ok) throw new Error(data.message || `HTTP ${res.status}`);
      setStatus({ ok: true, text: 'Đã phát sự kiện STARTER_MESSAGE_SENT thành công qua BFF.' });
    } catch (err) {
      setStatus({ ok: false, text: `Lỗi: ${err.message}` });
    } finally {
      setSending(false);
    }
  };

  return (
    <div style={{ maxWidth: '720px', margin: '1.5rem auto', padding: '1rem' }}>
      <div style={{
        background: 'rgba(15, 23, 42, 0.8)',
        border: '1px solid rgba(129, 140, 248, 0.34)',
        borderRadius: '20px',
        padding: '1.9rem',
        backdropFilter: 'blur(14px)',
        boxShadow: '0 24px 55px -20px rgba(2, 6, 23, 0.9)',
      }}>
        <span style={{
          display: 'inline-block',
          fontSize: '0.7rem',
          fontWeight: 700,
          letterSpacing: '0.04em',
          color: '#a5b4fc',
          background: 'rgba(99, 102, 241, 0.15)',
          border: '1px solid rgba(129, 140, 248, 0.3)',
          borderRadius: '999px',
          padding: '0.24rem 0.7rem',
          textTransform: 'uppercase',
        }}>
          Anti-Mesh Demo • Emitter (Không giữ secret trên trình duyệt)
        </span>

        <h1 style={{ margin: '0.8rem 0 0.4rem', fontSize: '1.65rem', fontWeight: 800, letterSpacing: '-0.025em' }}>
          Starter Emitter
        </h1>
        <p style={{ margin: '0 0 1.15rem', color: '#94a3b8', fontSize: '0.9rem', lineHeight: 1.55 }}>
          Gửi sự kiện an toàn qua BFF riêng của module — chỉ backend giữ <code>MODULE_SECRET</code> để ký HMAC-SHA256 kèm Nonce.
        </p>

        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '0.35rem', marginBottom: '1.35rem' }}>
          {PIPELINE.map((step, i) => (
            <React.Fragment key={step}>
              <span style={{
                fontSize: '0.7rem',
                fontWeight: 700,
                fontFamily: "'JetBrains Mono', monospace",
                padding: '0.25rem 0.55rem',
                borderRadius: '6px',
                background: i === 1 ? 'rgba(16,185,129,0.14)' : 'rgba(30,41,59,0.75)',
                color: i === 1 ? '#6ee7b7' : '#cbd5e1',
                border: `1px solid ${i === 1 ? 'rgba(16,185,129,0.3)' : 'rgba(148,163,184,0.16)'}`,
              }}>
                {step}
              </span>
              {i < PIPELINE.length - 1 && <span style={{ color: '#64748b', fontSize: '0.8rem' }}>→</span>}
            </React.Fragment>
          ))}
        </div>

        <form onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', gap: '0.95rem' }}>
          <label style={{ display: 'flex', flexDirection: 'column', gap: '0.35rem', fontSize: '0.8rem', fontWeight: 700, color: '#cbd5e1' }}>
            Người gửi
            <input
              type="text"
              value={sender}
              maxLength={80}
              onChange={(e) => setSender(e.target.value)}
              style={{
                padding: '0.65rem 0.85rem',
                borderRadius: '8px',
                border: '1px solid rgba(148,163,184,0.2)',
                background: 'rgba(2, 6, 23, 0.55)',
                color: '#f8fafc',
                fontFamily: 'inherit',
                fontSize: '0.88rem',
              }}
            />
          </label>

          <label style={{ display: 'flex', flexDirection: 'column', gap: '0.35rem', fontSize: '0.8rem', fontWeight: 700, color: '#cbd5e1' }}>
            Nội dung sự kiện
            <textarea
              required
              rows={3}
              maxLength={500}
              value={message}
              onChange={(e) => setMessage(e.target.value)}
              style={{
                padding: '0.65rem 0.85rem',
                borderRadius: '8px',
                border: '1px solid rgba(148,163,184,0.2)',
                background: 'rgba(2, 6, 23, 0.55)',
                color: '#f8fafc',
                fontFamily: 'inherit',
                fontSize: '0.88rem',
                resize: 'vertical',
              }}
            />
          </label>

          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.45rem' }}>
            {PRESETS.map((text) => (
              <button
                key={text}
                type="button"
                onClick={() => setMessage(text)}
                style={{
                  fontSize: '0.72rem',
                  fontWeight: 600,
                  padding: '0.32rem 0.65rem',
                  borderRadius: '999px',
                  border: '1px solid rgba(148,163,184,0.2)',
                  background: 'rgba(30,41,59,0.55)',
                  color: '#cbd5e1',
                  cursor: 'pointer',
                }}
              >
                {text}
              </button>
            ))}
          </div>

          <button
            type="submit"
            disabled={sending}
            style={{
              padding: '0.78rem',
              borderRadius: '10px',
              border: 'none',
              background: 'linear-gradient(135deg, #6366f1 0%, #4f46e5 100%)',
              color: '#fff',
              fontFamily: 'inherit',
              fontWeight: 700,
              fontSize: '0.9rem',
              cursor: sending ? 'wait' : 'pointer',
              boxShadow: '0 8px 20px -6px rgba(99,102,241,0.75)',
            }}
          >
            {sending ? 'Đang gửi...' : 'Phát STARTER_MESSAGE_SENT'}
          </button>
        </form>

        {status && (
          <div style={{
            marginTop: '1rem',
            padding: '0.75rem 1rem',
            borderRadius: '10px',
            fontSize: '0.85rem',
            fontWeight: 600,
            background: status.ok ? 'rgba(16,185,129,0.14)' : 'rgba(239,68,68,0.14)',
            color: status.ok ? '#6ee7b7' : '#fca5a5',
            border: `1px solid ${status.ok ? 'rgba(16,185,129,0.35)' : 'rgba(239,68,68,0.35)'}`,
          }}>
            {status.text}
          </div>
        )}
      </div>
    </div>
  );
}
