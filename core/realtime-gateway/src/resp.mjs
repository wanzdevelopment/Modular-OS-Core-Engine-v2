import net from 'node:net';

/**
 * Minimal incremental RESP2 encoder/decoder for Redis Pub/Sub & commands (zero dependencies).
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
 * Persistent pipelined RESP2 command client (single reconnecting socket with FIFO queue).
 */
export class RedisCommandClient {
  constructor({ host, port, password = '', timeoutMs = 2000 }) {
    this.host = host;
    this.port = port;
    this.password = password;
    this.timeoutMs = timeoutMs;
    this.socket = null;
    this.buffer = Buffer.alloc(0);
    this.inFlight = [];
    this.pending = [];
    this.closed = false;
    this.connecting = false;
    this.authenticated = false;
  }

  send(args, timeoutMs = this.timeoutMs) {
    if (this.closed) {
      return Promise.reject(new Error('Redis command client is closed'));
    }

    return new Promise((resolve, reject) => {
      const entry = {
        args,
        isAuth: false,
        resolve,
        reject,
        timer: setTimeout(() => {
          this._removeEntry(entry);
          reject(new Error(`Redis ${args[0]} timed out`));
        }, timeoutMs),
      };

      if (this.socket && !this.socket.destroyed && this.authenticated) {
        this.inFlight.push(entry);
        this.socket.write(encodeRespCommand(args));
      } else {
        this.pending.push(entry);
        this._ensureConnected();
      }
    });
  }

  close() {
    this.closed = true;
    this._failAll(new Error('Redis command client closed'));
    if (this.socket) {
      this.socket.destroy();
      this.socket = null;
    }
  }

  _removeEntry(entry) {
    const idxPending = this.pending.indexOf(entry);
    if (idxPending !== -1) this.pending.splice(idxPending, 1);
    const idxInFlight = this.inFlight.indexOf(entry);
    if (idxInFlight !== -1) this.inFlight.splice(idxInFlight, 1);
  }

  _failAll(err) {
    const all = [...this.inFlight, ...this.pending];
    this.inFlight = [];
    this.pending = [];
    for (const entry of all) {
      if (entry.timer) clearTimeout(entry.timer);
      if (entry.reject) entry.reject(err);
    }
  }

  _ensureConnected() {
    if (this.closed || this.connecting || (this.socket && !this.socket.destroyed)) return;
    this.connecting = true;
    this.authenticated = false;
    this.buffer = Buffer.alloc(0);

    const socket = net.createConnection({ host: this.host, port: this.port });
    this.socket = socket;

    socket.on('connect', () => {
      this.connecting = false;
      if (this.password) {
        this.inFlight.push({ isAuth: true, timer: null, resolve: null, reject: null });
        socket.write(encodeRespCommand(['AUTH', this.password]));
      }
      this.authenticated = true;
      this._flushPending();
    });

    socket.on('data', (chunk) => {
      this.buffer = Buffer.concat([this.buffer, chunk]);
      while (true) {
        let parsed;
        try {
          parsed = parseRespFrame(this.buffer, 0);
        } catch (err) {
          socket.destroy(err);
          return;
        }
        if (!parsed) break;
        this.buffer = this.buffer.subarray(parsed.nextOffset);

        const entry = this.inFlight.shift();
        if (!entry) continue;
        if (entry.timer) clearTimeout(entry.timer);

        if (entry.isAuth) {
          if (parsed.value instanceof Error) {
            socket.destroy(parsed.value);
            return;
          }
          continue;
        }

        if (parsed.value instanceof Error) entry.reject(parsed.value);
        else entry.resolve(parsed.value);
      }
    });

    socket.on('error', (err) => {
      this.connecting = false;
      this.authenticated = false;
      this._failAll(err);
    });

    socket.on('close', () => {
      this.connecting = false;
      this.authenticated = false;
      this.socket = null;
      this._failAll(new Error('Redis connection closed'));
    });
  }

  _flushPending() {
    if (!this.socket || this.socket.destroyed) return;
    while (this.pending.length > 0) {
      const entry = this.pending.shift();
      this.inFlight.push(entry);
      this.socket.write(encodeRespCommand(entry.args));
    }
  }
}

/**
 * Convenience helper for one-shot EXISTS checks.
 */
export async function redisExists({ host, port, password = '', key, timeoutMs = 2000 }) {
  const client = new RedisCommandClient({ host, port, password, timeoutMs });
  try {
    const reply = await client.send(['EXISTS', key], timeoutMs);
    return typeof reply === 'number' && reply >= 1;
  } finally {
    client.close();
  }
}
