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
