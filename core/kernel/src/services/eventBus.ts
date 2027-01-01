import { randomUUID } from 'node:crypto';
import type { Knex } from 'knex';
import type { Redis } from 'ioredis';
import type { KernelConfig } from '../config.js';
import { matchesEventPattern, parseJson, toBool } from '../db/knex.js';
import { decryptSecret, hmacSha256Hex, isBackendUrlSafe } from './crypto.js';
import type { EventScope, ModuleRow } from '../types.js';

export const MAIN_CHANNEL = 'modular_os_events';
export const EVENT_LOG_KEY = 'modular_os_event_history';
export const STREAM_KEY = 'modular_os_events_stream';
const STREAM_MAX_LEN = 1000;

export interface EventRecord {
  id: string;
  stream_id?: string;
  event: string;
  source_module: string;
  scope: EventScope;
  target_user_id: number | null;
  payload: Record<string, unknown>;
  timestamp: string;
  epoch_ms: number;
}

export class EventBusService {
  constructor(
    private readonly db: Knex,
    private readonly redis: Redis | null,
    private readonly config: KernelConfig
  ) {}

  async publish(
    eventName: string,
    payload: Record<string, unknown>,
    sourceModuleId: string,
    scope: EventScope = 'public',
    targetUserId: number | null = null
  ): Promise<EventRecord> {
    const eventData: EventRecord = {
      id: randomUUID(),
      event: eventName,
      source_module: sourceModuleId,
      scope,
      target_user_id: targetUserId,
      payload,
      timestamp: new Date().toISOString(),
      epoch_ms: Date.now(),
    };

    const rawForStream = JSON.stringify(eventData);

    if (this.redis) {
      let streamId: string | null = null;
      try {
        const res = await this.redis.xadd(STREAM_KEY, 'MAXLEN', '~', String(STREAM_MAX_LEN), '*', 'data', rawForStream);
        if (typeof res === 'string' && res !== '') streamId = res;
      } catch (err) {
        console.warn('[core-kernel] Redis XADD failed:', (err as Error).message);
      }

      if (streamId) eventData.stream_id = streamId;
      const jsonEncoded = JSON.stringify(eventData);

      await this.redis.publish(MAIN_CHANNEL, jsonEncoded);
      await this.redis.publish(`${MAIN_CHANNEL}:${eventName}`, jsonEncoded);
      await this.redis.lpush(EVENT_LOG_KEY, jsonEncoded);
      await this.redis.ltrim(EVENT_LOG_KEY, 0, 99);
    }

    await this.dispatchWebhooks(eventData, sourceModuleId);
    return eventData;
  }

  private async dispatchWebhooks(eventData: EventRecord, sourceModuleId: string): Promise<void> {
    // Never leak private user/admin events to external module webhooks.
    if (eventData.scope !== 'public') return;

    let subscribers: ModuleRow[] = [];
    try {
      subscribers = await this.db<ModuleRow>('modules_registry')
        .whereNotNull('webhook_url')
        .whereNot('module_id', sourceModuleId)
        .select('*');
    } catch {
      return;
    }

    const body = JSON.stringify(eventData);
    const activeSubs = subscribers.filter(
      (m) => toBool(m.is_active) && matchesEventPattern(parseJson<string[] | null>(m.subscribed_events, null), eventData.event)
    );

    if (activeSubs.length === 0) return;

    // shortcut: concurrent in-process Promise.allSettled; move to a dedicated Redis queue worker if webhook fan-out grows past ~10 subscribers per event.
    await Promise.allSettled(
      activeSubs.map(async (moduleRow) => {
        const url = moduleRow.webhook_url || '';
        const ssrfErr = await isBackendUrlSafe(url, this.config);
        if (ssrfErr) {
          console.warn(`[core-kernel] Skipping unsafe webhook URL for [${moduleRow.module_id}]: ${ssrfErr}`);
          return;
        }

        const secret = decryptSecret(moduleRow.secret_key_encrypted, this.config.appKey);
        if (!secret) {
          console.warn(`[core-kernel] Skipping webhook for [${moduleRow.module_id}]: secret not configured.`);
          return;
        }

        const parsed = new URL(url);
        const path = '/' + parsed.pathname.replace(/^\/+/, '');
        const timestamp = String(Date.now());
        const nonce = randomUUID();
        const canonical = `POST\n${path}\n${timestamp}\n${nonce}\n${body}`;
        const signature = hmacSha256Hex(canonical, secret);

        try {
          await fetch(url, {
            method: 'POST',
            redirect: 'manual',
            signal: AbortSignal.timeout(2000),
            headers: {
              'Content-Type': 'application/json',
              'X-Module-ID': 'core-kernel',
              'X-Timestamp': timestamp,
              'X-Nonce': nonce,
              'X-HMAC-Signature': signature,
              'X-Event-ID': eventData.id,
              'X-Event-Name': eventData.event,
            },
            body,
          });
        } catch (err) {
          console.warn(`[core-kernel] Webhook delivery failed for [${moduleRow.module_id}] (${eventData.event}):`, (err as Error).message);
        }
      })
    );
  }

  async getRecentEvents(limit = 50): Promise<EventRecord[]> {
    if (!this.redis) return [];
    try {
      const raw = await this.redis.lrange(EVENT_LOG_KEY, 0, Math.max(0, limit - 1));
      return raw
        .map((item) => {
          try {
            return JSON.parse(item) as EventRecord;
          } catch {
            return null;
          }
        })
        .filter((x): x is EventRecord => x !== null);
    } catch {
      return [];
    }
  }
}
