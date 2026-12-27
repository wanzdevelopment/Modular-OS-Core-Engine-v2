<?php

return [
    'jwt' => [
        'secret' => env('JWT_SECRET'),
        'ttl_seconds' => (int) env('JWT_TTL_SECONDS', 900),
        'refresh_ttl_seconds' => (int) env('REFRESH_TTL_SECONDS', 604800),
        'issuer' => env('JWT_ISSUER', 'modular-os-kernel'),
        'algo' => 'HS256',
    ],

    'cookies' => [
        'access_name' => 'mos_access_token',
        'refresh_name' => 'mos_refresh_token',
        'secure' => (env('COOKIE_SECURE') === null || env('COOKIE_SECURE') === '')
            ? null
            : filter_var(env('COOKIE_SECURE'), FILTER_VALIDATE_BOOLEAN),
    ],

    'gatekeeper' => [
        'timestamp_skew_seconds' => (int) env('GATEKEEPER_TIMESTAMP_SKEW', 60),
        'nonce_ttl_seconds' => (int) env('GATEKEEPER_NONCE_TTL', 180),
    ],

    'event_bus' => [
        'reserved_prefixes' => ['MODULE_', 'EXTENSION_', 'USER_', 'CORE_', 'SYSTEM_'],
        'default_allowed_scopes' => ['public'],
        'sse_ticket_ttl_seconds' => (int) env('SSE_TICKET_TTL_SECONDS', 30),
    ],

    'cams' => [
        'superadmin_enabled' => filter_var(env('CAMS_SUPERADMIN_ENABLED', false), FILTER_VALIDATE_BOOLEAN),
        'superadmin_email' => env('CAMS_SUPERADMIN_EMAIL', 'admin@modular-os.internal'),
        'superadmin_password' => env('CAMS_SUPERADMIN_PASSWORD'),
        'login_rate_limit_per_minute' => (int) env('CAMS_LOGIN_RATE_LIMIT', 10),
    ],

    'security' => [
        'allowed_module_origins' => array_values(array_filter(array_map(
            static fn(string $origin): string => rtrim(trim($origin), '/'),
            explode(',', (string) env('ALLOWED_MODULE_ORIGINS', ''))
        ))),
        'allowed_backend_hosts' => array_values(array_filter(array_map(
            static fn(string $host): string => strtolower(trim($host)),
            explode(',', (string) env('ALLOWED_BACKEND_HOSTS', '*-api'))
        ))),
        'blocked_backend_hosts' => [
            'localhost',
            'mysql',
            'mariadb',
            'postgres',
            'postgresql',
            'redis-broker',
            'laravel-core',
            'realtime-gateway',
            'nginx-proxy',
            'caddy',
        ],
    ],
];
