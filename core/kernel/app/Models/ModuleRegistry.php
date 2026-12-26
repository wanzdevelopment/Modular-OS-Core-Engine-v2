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

    protected $table = 'modules_registry';

    protected $fillable = [
        'module_id',
        'name',
        'frontend_type',
        'remote_entry_url',
        'backend_url',
        'health_url',
        'secret_key_encrypted',
        'secret_key_preview',
        'is_active',
        'is_default_home',
        'requires_auth',
        'allowed_events',
        'allowed_scopes',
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
            } catch (\Throwable $e) {
                Log::warning('Redis backend route delete failed: ' . $e->getMessage());
            }
        });
    }

    /**
     * Mirror active module backend_url into Redis so realtime-gateway can proxy /api/modules/<id>/* dynamically.
     */
    public static function syncBackendRoute(self $module): void
    {
        try {
            $key = self::BACKEND_REDIS_PREFIX . $module->module_id;
            if ($module->is_active && !empty($module->backend_url)) {
                Redis::set($key, json_encode([
                    'url' => rtrim((string) $module->backend_url, '/'),
                    'requires_auth' => (bool) $module->requires_auth,
                ]));
            } else {
                Redis::del($key);
            }
        } catch (\Throwable $e) {
            Log::warning('Redis backend route sync failed: ' . $e->getMessage());
        }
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
