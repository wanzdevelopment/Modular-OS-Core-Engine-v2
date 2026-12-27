<?php

namespace App\Models;

use Illuminate\Contracts\Encryption\DecryptException;
use Illuminate\Database\Eloquent\Factories\HasFactory;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Facades\Redis;

class ModuleRegistry extends Model
{
    use HasFactory;

    public const BACKEND_REDIS_PREFIX = 'module:backend:';
    public const ACCESS_REDIS_PREFIX = 'module:access:';

    protected $table = 'modules_registry';

    protected $fillable = [
        'module_id',
        'name',
        'frontend_type',
        'remote_entry_url',
        'backend_url',
        'health_url',
        'webhook_url',
        'secret_key_encrypted',
        'secret_key_preview',
        'is_active',
        'is_default_home',
        'requires_auth',
        'allowed_events',
        'allowed_scopes',
        'subscribed_events',
    ];

    protected $hidden = [
        'secret_key_encrypted',
    ];

    protected $casts = [
        'is_active' => 'boolean',
        'is_default_home' => 'boolean',
        'requires_auth' => 'boolean',
        'secret_key_encrypted' => 'encrypted',
        'allowed_events' => 'array',
        'allowed_scopes' => 'array',
        'subscribed_events' => 'array',
    ];

    protected $appends = [
        'url',
        'has_secret',
    ];

    protected static function booted(): void
    {
        static::saved(static function (self $module): void {
            static::syncBackendRoute($module);
        });

        static::deleted(static function (self $module): void {
            try {
                Redis::del(self::BACKEND_REDIS_PREFIX . $module->module_id);
                Redis::del(self::ACCESS_REDIS_PREFIX . $module->module_id);
            } catch (\Throwable $e) {
                Log::warning('Redis backend route delete failed: ' . $e->getMessage());
            }
        });
    }

    /**
     * Mirror active module backend_url and access flags into Redis for realtime-gateway & Nginx auth_request.
     */
    public static function syncBackendRoute(self $module): void
    {
        try {
            $backendKey = self::BACKEND_REDIS_PREFIX . $module->module_id;
            if ($module->is_active && !empty($module->backend_url)) {
                Redis::set($backendKey, json_encode([
                    'url' => rtrim((string) $module->backend_url, '/'),
                    'requires_auth' => (bool) $module->requires_auth,
                ]));
            } else {
                Redis::del($backendKey);
            }

            Redis::set(self::ACCESS_REDIS_PREFIX . $module->module_id, json_encode([
                'active' => (bool) $module->is_active,
                'requires_auth' => (bool) $module->requires_auth,
            ]));
        } catch (\Throwable $e) {
            Log::warning('Redis backend route sync failed: ' . $e->getMessage());
        }
    }

    public static function syncAllRoutes(): void
    {
        foreach (static::all() as $module) {
            static::syncBackendRoute($module);
        }
    }

    /**
     * SSRF-safe validation for internal/allowlisted module backend_url, health_url, and webhook_url.
     */
    public static function isBackendUrlSafe(string $url): ?string
    {
        if (preg_match('/[\x00-\x1F\x7F]/', $url)) {
            return 'contains control characters';
        }

        $parts = parse_url($url);
        if (!$parts || empty($parts['scheme']) || empty($parts['host'])) {
            return 'must be a valid http(s) URL';
        }

        if (isset($parts['user']) || isset($parts['pass'])) {
            return 'must not embed credentials';
        }

        $scheme = strtolower($parts['scheme']);
        if (!in_array($scheme, ['http', 'https'], true)) {
            return "scheme [{$scheme}] is not permitted";
        }

        $host = strtolower(trim($parts['host'], '[]'));
        $blockedHosts = config('modular.security.blocked_backend_hosts', []);
        if (in_array($host, $blockedHosts, true)) {
            return "host [{$host}] is blocked";
        }

        if (filter_var($host, FILTER_VALIDATE_IP) !== false) {
            if (
                str_starts_with($host, '127.')
                || str_starts_with($host, '169.254.')
                || $host === '0.0.0.0'
                || $host === '::1'
                || str_starts_with($host, 'fe80:')
            ) {
                return "IP [{$host}] is blocked";
            }
        }

        $allowedPatterns = config('modular.security.allowed_backend_hosts', ['*-api']);
        $matched = false;
        foreach ($allowedPatterns as $pattern) {
            if ($pattern !== '' && fnmatch($pattern, $host, FNM_CASEFOLD)) {
                $matched = true;
                break;
            }
        }

        if (!$matched) {
            return "host [{$host}] does not match ALLOWED_BACKEND_HOSTS";
        }

        if (filter_var($host, FILTER_VALIDATE_IP) === false) {
            $resolved = @gethostbynamel($host);
            if (is_array($resolved)) {
                foreach ($resolved as $ip) {
                    if (
                        str_starts_with($ip, '127.')
                        || str_starts_with($ip, '169.254.')
                        || $ip === '0.0.0.0'
                    ) {
                        return "host [{$host}] resolves to blocked IP [{$ip}]";
                    }
                }
            }
        }

        return null;
    }

    public function subscribesToEvent(string $eventName): bool
    {
        if (empty($this->subscribed_events) || !is_array($this->subscribed_events)) {
            return false;
        }
        foreach ($this->subscribed_events as $pattern) {
            $pattern = (string) $pattern;
            if ($pattern === '*' || $pattern === $eventName) {
                return true;
            }
            if (str_ends_with($pattern, '*') && str_starts_with($eventName, substr($pattern, 0, -1))) {
                return true;
            }
        }
        return false;
    }

    public function scopeActive($query)
    {
        return $query->where('is_active', true);
    }

    public function getUrlAttribute(): string
    {
        return (string) ($this->attributes['remote_entry_url'] ?? '');
    }

    public function getHasSecretAttribute(): bool
    {
        return !empty($this->attributes['secret_key_encrypted']);
    }

    public function getDecryptedSecret(): ?string
    {
        try {
            $secret = $this->secret_key_encrypted;
            return is_string($secret) && $secret !== '' ? $secret : null;
        } catch (DecryptException) {
            return null;
        }
    }
}
