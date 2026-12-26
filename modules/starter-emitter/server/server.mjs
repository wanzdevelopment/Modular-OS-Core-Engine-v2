import http from 'node:http';
import { publishEvent } from '@modular-os/bridge/server';

const PORT = Number.parseInt(process.env.PORT || '4101', 10);
const MODULE_ID = process.env.MODULE_ID || 'starter-emitter';
const MODULE_SECRET = process.env.MODULE_SECRET || '';
const GATEWAY_URL = process.env.GATEWAY_URL || 'http://laravel-core:8000/api';
const MAX_BODY_BYTES = 16 * 1024;

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        reject(Object.assign(new Error('Payload too large'), { status: 413 }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'));
      } catch {
        reject(Object.assign(new Error('Invalid JSON body'), { status: 400 }));
      }
    });
    req.on('error', reject);
  });
}

function sendJson(res, status, data) {
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(data));
}

const server = http.createServer(async (req, res) => {
  const urlObj = new URL(req.url || '/', 'http://localhost');

  if (req.method === 'GET' && urlObj.pathname === '/health') {
    sendJson(res, 200, { module: MODULE_ID, status: 'ok', configured: Boolean(MODULE_SECRET) });
    return;
  }

  if (req.method === 'POST' && urlObj.pathname === '/emit') {
    if (!MODULE_SECRET) {
      sendJson(res, 503, { success: false, message: 'MODULE_SECRET is not configured on emitter backend.' });
      return;
    }

    let body;
    try {
      body = await readJsonBody(req);
    } catch (err) {
      sendJson(res, err.status || 400, { success: false, message: err.message });
      return;
    }

    const message = typeof body.message === 'string' ? body.message.trim() : '';
    const sender = typeof body.sender === 'string' ? body.sender.trim().slice(0, 80) : 'anonymous';
    if (!message || message.length > 500) {
      sendJson(res, 422, { success: false, message: 'message must be between 1 and 500 characters.' });
      return;
    }

    try {
      const result = await publishEvent({
        gatewayUrl: GATEWAY_URL,
        moduleId: MODULE_ID,
        moduleSecret: MODULE_SECRET,
        event: 'STARTER_MESSAGE_SENT',
        payload: { message, sender, sent_at: new Date().toISOString() },
        scope: 'public',
      });
      sendJson(res, 201, { success: true, message: 'Event published via Core Gateway.', data: result });
    } catch (err) {
      console.error(`[${MODULE_ID}] Publish error:`, err.message);
      sendJson(res, 502, { success: false, message: 'Failed to publish event to Core Gateway.' });
    }
    return;
  }

  sendJson(res, 404, { success: false, message: 'Not found' });
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`[${MODULE_ID}] BFF listening on :${PORT} (gateway: ${GATEWAY_URL})`);
});
