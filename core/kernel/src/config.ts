export type DbConnectionType = 'mysql' | 'mariadb' | 'pgsql';

function parseBoolEnv(raw: string | undefined, fallback: boolean): boolean {
  if (raw === undefined || raw.trim() === '') return fallback;
  const v = raw.trim().toLowerCase();
  return v === 'true' || v === '1' || v === 'yes';
}

function parseOptionalBoolEnv(raw: string | undefined): boolean | null {
  if (raw === undefined || raw.trim() === '') return null;
  const v = raw.trim().toLowerCase();
  if (v === 'true' || v === '1' || v === 'yes') return true;
  if (v === 'false' || v === '0' || v === 'no') return false;
  return null;
}

function parseListEnv(raw: string | undefined, defaults: string[] = []): string[] {
  if (raw === undefined) return defaults;
  const list = raw
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  return list.length > 0 ? list : defaults;
}

function normalizeDbConnection(raw: string | undefined): DbConnectionType {
  const v = (raw || 'mysql').trim().toLowerCase();
  if (v === 'postgres' || v === 'postgresql' || v === 'pgsql') return 'pgsql';
  if (v === 'mariadb') return 'mariadb';
  return 'mysql';
}

export function loadConfig() {
  const dbConnection = normalizeDbConnection(process.env.DB_CONNECTION);
  const defaultPort = dbConnection === 'pgsql' ? 5432 : 3306;

  return {
    port: Number.parseInt(process.env.PORT || '8000', 10),
    appEnv: process.env.APP_ENV || process.env.NODE_ENV || 'production',
    appDebug: parseBoolEnv(process.env.APP_DEBUG, false),
    appKey: process.env.APP_KEY || '',
    appUrl: (process.env.APP_URL || 'http://localhost').replace(/\/+$/, ''),
    shellIndexPath: process.env.SHELL_INDEX_PATH || '/app/public/shell/index.html',

    db: {
      connection: dbConnection,
      host: process.env.DB_HOST || (dbConnection === 'pgsql' ? 'postgres' : dbConnection === 'mariadb' ? 'mariadb' : 'mysql'),
      port: Number.parseInt(process.env.DB_PORT || String(defaultPort), 10),
      database: process.env.DB_DATABASE || process.env.MYSQL_DATABASE || 'modular_os_db',
      user: process.env.DB_USERNAME || process.env.MYSQL_USER || 'modular_user',
      password: process.env.DB_PASSWORD || process.env.MYSQL_PASSWORD || '',
    },

    redis: {
      host: process.env.REDIS_HOST || 'redis-broker',
      port: Number.parseInt(process.env.REDIS_PORT || '6379', 10),
      password: process.env.REDIS_PASSWORD || '',
      prefix: process.env.REDIS_PREFIX || '',
    },

    jwt: {
      secret: process.env.JWT_SECRET || '',
      ttlSeconds: Math.max(60, Number.parseInt(process.env.JWT_TTL_SECONDS || '900', 10)),
      refreshTtlSeconds: Math.max(60, Number.parseInt(process.env.REFRESH_TTL_SECONDS || '604800', 10)),
      issuer: process.env.JWT_ISSUER || 'modular-os-kernel',
    },

    cookies: {
      accessName: 'mos_access_token',
      refreshName: 'mos_refresh_token',
      secure: parseOptionalBoolEnv(process.env.COOKIE_SECURE),
    },

    gatekeeper: {
      timestampSkewSeconds: Number.parseInt(process.env.GATEKEEPER_TIMESTAMP_SKEW || '60', 10),
      nonceTtlSeconds: Number.parseInt(process.env.GATEKEEPER_NONCE_TTL || '180', 10),
    },

    eventBus: {
      reservedPrefixes: ['MODULE_', 'EXTENSION_', 'USER_', 'CORE_', 'SYSTEM_'],
      defaultAllowedScopes: ['public'],
      sseTicketTtlSeconds: Math.max(5, Number.parseInt(process.env.SSE_TICKET_TTL_SECONDS || '30', 10)),
    },

    cams: {
      superadminEnabled: parseBoolEnv(process.env.CAMS_SUPERADMIN_ENABLED, false),
      superadminEmail: (process.env.CAMS_SUPERADMIN_EMAIL || 'admin@modular-os.internal').trim().toLowerCase(),
      superadminPassword: process.env.CAMS_SUPERADMIN_PASSWORD || '',
      loginRateLimitPerMinute: Math.max(1, Number.parseInt(process.env.CAMS_LOGIN_RATE_LIMIT || '10', 10)),
    },

    starterEmitterSecret: process.env.STARTER_EMITTER_SECRET || '',

    corsAllowedOrigins: parseListEnv(process.env.CORS_ALLOWED_ORIGINS, ['http://localhost']).map((o) =>
      o.replace(/\/+$/, '')
    ),

    security: {
      allowedModuleOrigins: parseListEnv(process.env.ALLOWED_MODULE_ORIGINS, []).map((o) =>
        o.toLowerCase().replace(/\/+$/, '')
      ),
      allowedBackendHosts: parseListEnv(process.env.ALLOWED_BACKEND_HOSTS, ['*-api']).map((h) => h.toLowerCase()),
      blockedBackendHosts: [
        'localhost',
        'mysql',
        'mariadb',
        'postgres',
        'postgresql',
        'redis-broker',
        'core-kernel',
        'laravel-core',
        'realtime-gateway',
        'module-proxy',
        'nginx-proxy',
        'caddy',
      ],
    },
  };
}

export type KernelConfig = ReturnType<typeof loadConfig>;
