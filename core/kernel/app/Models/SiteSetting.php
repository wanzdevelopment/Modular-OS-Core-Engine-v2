<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Log;

class SiteSetting extends Model
{
    public const DEFAULTS = [
        'site_name' => 'ModularOS',
        'site_tagline' => 'Microkernel Website Engine',
        'maintenance_mode' => false,
        'public_nav' => [],
    ];

    protected $table = 'site_settings';

    protected $primaryKey = 'key';

    public $incrementing = false;

    protected $keyType = 'string';

    public $timestamps = false;

    protected $fillable = [
        'key',
        'value',
        'updated_at',
    ];

    protected $casts = [
        'value' => 'array',
        'updated_at' => 'datetime',
    ];

    public static function getConfig(): array
    {
        $config = self::DEFAULTS;
        try {
            $rows = static::whereIn('key', array_keys(self::DEFAULTS))->get();
            foreach ($rows as $row) {
                $config[$row->key] = $row->value;
            }
        } catch (\Throwable $e) {
            Log::warning('SiteSetting read failed: ' . $e->getMessage());
        }

        return $config;
    }

    public static function setMany(array $pairs): array
    {
        $allowed = array_keys(self::DEFAULTS);
        DB::transaction(function () use ($pairs, $allowed): void {
            $now = now();
            foreach ($pairs as $key => $value) {
                if (!in_array($key, $allowed, true)) {
                    continue;
                }
                static::updateOrCreate(
                    ['key' => $key],
                    ['value' => $value, 'updated_at' => $now]
                );
            }
        });

        return static::getConfig();
    }
}
