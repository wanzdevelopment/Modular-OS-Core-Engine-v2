<?php

namespace App\Models;

use Illuminate\Contracts\Encryption\DecryptException;
use Illuminate\Database\Eloquent\Factories\HasFactory;
use Illuminate\Database\Eloquent\Model;

class ModuleRegistry extends Model
{
    use HasFactory;

    protected $table = 'modules_registry';

    protected $fillable = [
        'module_id',
        'name',
        'frontend_type',
        'remote_entry_url',
        'url',
        'secret_key_encrypted',
        'secret_key_preview',
        'secret_key_hash',
        'secret_key',
        'is_active',
        'is_default_home',
        'requires_auth',
    ];

    protected $hidden = [
        'secret_key',
        'secret_key_hash',
        'secret_key_encrypted',
    ];

    protected $casts = [
        'is_active' => 'boolean',
        'is_default_home' => 'boolean',
        'requires_auth' => 'boolean',
        'secret_key_encrypted' => 'encrypted',
    ];

    protected $appends = [
        'url',
        'has_secret',
    ];

    /**
     * Scope lọc các module đang hoạt động
     */
    public function scopeActive($query)
    {
        return $query->where('is_active', true);
    }

    public function getUrlAttribute(): string
    {
        return (string) ($this->attributes['url'] ?? $this->attributes['remote_entry_url'] ?? '');
    }

    public function setUrlAttribute($value): void
    {
        $this->attributes['url'] = $value;
        if (!isset($this->attributes['remote_entry_url']) || empty($this->attributes['remote_entry_url'])) {
            $this->attributes['remote_entry_url'] = $value;
        }
    }

    public function getHasSecretAttribute(): bool
    {
        return !empty($this->attributes['secret_key_encrypted']);
    }

    /**
     * Decrypt the module HMAC secret for server-side signature verification only.
     */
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
