import knex, { type Knex } from 'knex';
import type { KernelConfig } from '../config.js';
import type { ExtensionRow, ModuleRow, SafeUserRow, SerializedExtension, SerializedModule, UserRow } from '../types.js';

export function createDb(config: KernelConfig): Knex {
  const client = config.db.connection === 'pgsql' ? 'pg' : 'mysql2';
  return knex({
    client,
    connection: {
      host: config.db.host,
      port: config.db.port,
      database: config.db.database,
      user: config.db.user,
      password: config.db.password,
      ...(client === 'mysql2' ? { charset: 'utf8mb4', timezone: 'Z' } : {}),
    },
    pool: { min: 1, max: 10 },
  });
}

export function isPg(db: Knex): boolean {
  return db.client.config.client === 'pg';
}

export function toBool(value: unknown): boolean {
  return value === true || value === 1 || value === '1' || value === 'true';
}

export function toIso(value: Date | string | null | undefined): string | null {
  if (!value) return null;
  if (value instanceof Date) return value.toISOString();
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? String(value) : parsed.toISOString();
}

export function parseJson<T = unknown>(value: unknown, fallback: T): T {
  if (value === null || value === undefined) return fallback;
  if (typeof value === 'string') {
    try {
      return JSON.parse(value) as T;
    } catch {
      return fallback;
    }
  }
  return value as T;
}

export function toJsonParam(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  return JSON.stringify(value);
}

export async function insertReturningId(
  db: Knex | Knex.Transaction,
  table: string,
  row: Record<string, unknown>
): Promise<number> {
  if (isPg(db)) {
    const [inserted] = await db(table).insert(row).returning('id');
    return typeof inserted === 'object' && inserted !== null ? Number(inserted.id) : Number(inserted);
  }
  const [id] = await db(table).insert(row);
  return Number(id);
}

export function serializeUser(row: UserRow): SafeUserRow {
  return {
    id: Number(row.id),
    email: row.email,
    display_name: row.display_name,
    avatar: row.avatar ?? null,
    global_role: row.global_role,
    status: row.status,
    last_login_at: toIso(row.last_login_at),
    created_at: toIso(row.created_at),
    updated_at: toIso(row.updated_at),
  };
}

export function serializeModule(row: ModuleRow): SerializedModule {
  return {
    id: Number(row.id),
    module_id: row.module_id,
    name: row.name,
    frontend_type: row.frontend_type,
    remote_entry_url: row.remote_entry_url,
    url: row.remote_entry_url,
    backend_url: row.backend_url ?? null,
    health_url: row.health_url ?? null,
    webhook_url: row.webhook_url ?? null,
    secret_key_preview: row.secret_key_preview ?? null,
    has_secret: Boolean(row.secret_key_encrypted),
    is_active: toBool(row.is_active),
    is_default_home: toBool(row.is_default_home),
    requires_auth: toBool(row.requires_auth),
    allowed_events: parseJson<string[] | null>(row.allowed_events, null),
    allowed_scopes: parseJson<string[] | null>(row.allowed_scopes, null),
    subscribed_events: parseJson<string[] | null>(row.subscribed_events, null),
    created_at: toIso(row.created_at),
    updated_at: toIso(row.updated_at),
  };
}

export function serializeExtension(row: ExtensionRow): SerializedExtension {
  return {
    id: Number(row.id),
    identifier: row.identifier,
    name: row.name,
    slot: row.slot ?? null,
    entry_url: row.entry_url ?? null,
    is_active: toBool(row.is_active),
    created_at: toIso(row.created_at),
    updated_at: toIso(row.updated_at),
  };
}

export function matchesEventPattern(patterns: string[] | null, eventName: string): boolean {
  if (!patterns || !Array.isArray(patterns)) return false;
  return patterns.some((raw) => {
    const pattern = String(raw);
    if (pattern === '*' || pattern === eventName) return true;
    return pattern.endsWith('*') && eventName.startsWith(pattern.slice(0, -1));
  });
}
