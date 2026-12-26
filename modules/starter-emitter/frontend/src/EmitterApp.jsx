import React, { useState } from 'react';

const PRESETS = [
  'Ping via Anti-Mesh event bus v2',
  'Verify HMAC-SHA256 + Nonce BFF path',
  'Sync state across subscribed SSE clients',
];

const PIPELINE = ['Browser UI', 'Module BFF [HMAC+Nonce]', 'Gatekeeper', 'Redis Pub/Sub', 'SSE'];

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
      setStatus({ ok: true, status: res.status, text: 'Published STARTER_MESSAGE_SENT via BFF.' });
    } catch (err) {
      setStatus({ ok: false, text: err.message });
    } finally {
      setSending(false);
    }
  };

  return (
    <div style={{ maxWidth: '720px', margin: '0 auto', padding: '20px 16px' }}>
      <div style={{ background: '#16181c', border: '1px solid #272b33', borderRadius: '4px', overflow: 'hidden' }}>
        <div style={{ padding: '12px 16px', borderBottom: '1px solid #272b33', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
          <div>
            <div style={{ fontSize: '15px', fontWeight: 600, color: '#eceef2' }}>starter-emitter</div>
            <div style={{ fontSize: '12px', color: '#949ba8' }}>
              Browser posts to module BFF; <code>MODULE_SECRET</code> stays server-side.
            </div>
          </div>
          <span style={{ fontFamily: "'IBM Plex Mono', monospace", fontSize: '10.5px', padding: '2px 6px', borderRadius: '2px', border: '1px solid #353a45', background: '#1c1f24', color: '#949ba8' }}>
            EVENT: STARTER_MESSAGE_SENT
          </span>
        </div>

        <div style={{ padding: '10px 16px', borderBottom: '1px solid #272b33', background: '#111214', display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '6px', fontFamily: "'IBM Plex Mono', monospace", fontSize: '11px', color: '#949ba8' }}>
          {PIPELINE.map((step, i) => (
            <React.Fragment key={step}>
              <span style={{ color: i === 1 ? '#d97736' : '#cfd6e3' }}>{step}</span>
              {i < PIPELINE.length - 1 && <span style={{ color: '#68707d' }}>→</span>}
            </React.Fragment>
          ))}
        </div>

        <form onSubmit={handleSubmit} style={{ padding: '16px', display: 'flex', flexDirection: 'column', gap: '12px' }}>
          <div>
            <label style={{ display: 'block', marginBottom: '5px', fontSize: '12px', fontWeight: 500, color: '#949ba8' }}>Sender</label>
            <input
              type="text"
              value={sender}
              maxLength={80}
              onChange={(e) => setSender(e.target.value)}
              style={{ width: '100%', height: '32px', padding: '0 10px', borderRadius: '4px', border: '1px solid #353a45', background: '#111214', color: '#eceef2', fontFamily: "'IBM Plex Mono', monospace", fontSize: '12.5px' }}
            />
          </div>

          <div>
            <label style={{ display: 'block', marginBottom: '5px', fontSize: '12px', fontWeight: 500, color: '#949ba8' }}>Message Payload</label>
            <textarea
              required
              rows={3}
              maxLength={500}
              value={message}
              onChange={(e) => setMessage(e.target.value)}
              style={{ width: '100%', padding: '8px 10px', borderRadius: '4px', border: '1px solid #353a45', background: '#111214', color: '#eceef2', fontFamily: 'inherit', fontSize: '13px', resize: 'vertical' }}
            />
          </div>

          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px' }}>
            {PRESETS.map((text) => (
              <button
                key={text}
                type="button"
                onClick={() => setMessage(text)}
                style={{ height: '26px', padding: '0 8px', borderRadius: '4px', border: '1px solid #272b33', background: '#1c1f24', color: '#949ba8', fontSize: '11.5px', cursor: 'pointer' }}
              >
                {text}
              </button>
            ))}
          </div>

          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '10px', flexWrap: 'wrap', paddingTop: '6px', borderTop: '1px solid #272b33' }}>
            <span style={{ fontFamily: "'IBM Plex Mono', monospace", fontSize: '11px', color: '#68707d' }}>
              POST /api/modules/starter-emitter/emit
            </span>
            <button
              type="submit"
              disabled={sending}
              style={{ height: '32px', padding: '0 14px', borderRadius: '4px', border: 'none', background: '#d97736', color: '#111214', fontWeight: 600, fontSize: '12.5px', cursor: sending ? 'wait' : 'pointer' }}
            >
              {sending ? 'Publishing...' : 'Publish Event'}
            </button>
          </div>
        </form>

        {status && (
          <div style={{
            padding: '10px 16px',
            borderTop: '1px solid #272b33',
            borderLeft: `3px solid ${status.ok ? '#34a867' : '#d9534f'}`,
            background: '#111214',
            fontFamily: "'IBM Plex Mono', monospace",
            fontSize: '12px',
            color: status.ok ? '#34a867' : '#d9534f',
          }}>
            {status.ok ? `[${status.status}] ${status.text}` : `[ERR] ${status.text}`}
          </div>
        )}
      </div>
    </div>
  );
}
