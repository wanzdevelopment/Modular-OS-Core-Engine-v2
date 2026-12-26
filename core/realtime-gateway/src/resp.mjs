import net from 'node:net';

/**
 * Minimal incremental RESP2 encoder/decoder for Redis Pub/Sub & revocation checks (zero dependencies).
 */

export function encodeRespCommand(args) {
  let out = `*${args.length}\r\n`;
  for (const arg of args) {
    const str = String(arg);
    const bytes = Buffer.byteLength(str, 'utf8');
    out += `$${bytes}\r\n${str}\r\n`;
  }
  return out;
}

/**
 * Attempt to parse one RESP2 frame from buffer starting at offset.
 * Returns { value, nextOffset } or null when more bytes are needed.
 */
export function parseRespFrame(buffer, offset = 0) {
  if (offset >= buffer.length) return null;

  const lineEnd = buffer.indexOf('\r\n', offset);
  if (lineEnd === -1) return null;

  const prefix = String.fromCharCode(buffer[offset]);
  const header = buffer.subarray(offset + 1, lineEnd).toString('utf8');
  const afterHeader = lineEnd + 2;

  if (prefix === '+' || prefix === '-') {
    return { value: prefix === '-' ? new Error(header) : header, nextOffset: afterHeader };
  }

  if (prefix === ':') {
    return { value: Number.parseInt(header, 10), nextOffset: afterHeader };
  }

  if (prefix === '$') {
    const len = Number.parseInt(header, 10);
    if (len < 0) return { value: null, nextOffset: afterHeader };
    const end = afterHeader + len;
    if (buffer.length < end + 2) return null;
    return { value: buffer.subarray(afterHeader, end).toString('utf8'), nextOffset: end + 2 };
  }

  if (prefix === '*') {
    const count = Number.parseInt(header, 10);
    if (count < 0) return { value: null, nextOffset: afterHeader };
    const items = [];
    let cursor = afterHeader;
    for (let i = 0; i < count; i++) {
      const parsed = parseRespFrame(buffer, cursor);
      if (!parsed) return null;
      items.push(parsed.value);
      cursor = parsed.nextOffset;
    }
    return { value: items, nextOffset: cursor };
  }

  throw new Error(`Unsupported RESP prefix: ${prefix}`);
}

/**
 * Run EXISTS <key> against Redis using a short-lived raw RESP2 socket.
 */
export function redisExists({ host, port, password = '', key, timeoutMs = 2000 }) {
  return new Promise((resolve, reject) => {
    let settled = false;
    let buffer = Buffer.alloc(0);
    let pendingAuth = Boolean(password);
    const socket = net.createConnection({ host, port });

    const finish = (fn, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      socket.destroy();
      fn(value);
    };

    const timer = setTimeout(() => finish(reject, new Error('Redis EXISTS timed out')), timeoutMs);

    socket.on('connect', () => {
      if (password) socket.write(encodeRespCommand(['AUTH', password]));
      socket.write(encodeRespCommand(['EXISTS', key]));
      socket.write(encodeRespCommand(['QUIT']));
    });

    socket.on('data', (chunk) => {
      buffer = Buffer.concat([buffer, chunk]);
      while (!settled) {
        let parsed;
        try {
          parsed = parseRespFrame(buffer, 0);
        } catch (err) {
          finish(reject, err);
          return;
        }
        if (!parsed) break;
        buffer = buffer.subarray(parsed.nextOffset);

        if (parsed.value instanceof Error) {
          finish(reject, parsed.value);
          return;
        }
        if (pendingAuth) {
          pendingAuth = false;
          continue;
        }
        finish(resolve, typeof parsed.value === 'number' && parsed.value >= 1);
      }
    });

    socket.on('error', (err) => finish(reject, err));
    socket.on('close', () => finish(reject, new Error('Redis connection closed before EXISTS reply')));
  });
}
