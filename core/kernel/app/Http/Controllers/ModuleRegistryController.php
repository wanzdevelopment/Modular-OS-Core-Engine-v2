<?php

namespace App\Http\Controllers;

use App\Models\ExtensionRegistry;
use App\Models\ModuleRegistry;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Facades\Redis;

/**
 * ModuleRegistryController: Public discovery, bootstrap payload, and health checks.
 */
class ModuleRegistryController extends Controller
{
    private const PUBLIC_MODULE_FIELDS = [
        'id',
        'module_id',
        'name',
        'frontend_type',
        'remote_entry_url',
        'is_active',
        'is_default_home',
        'requires_auth',
    ];

    /**
     * GET /api/modules
     */
    public function index()
    {
        $modules = ModuleRegistry::active()
            ->select(self::PUBLIC_MODULE_FIELDS)
            ->get();

        return response()->json([
            'success' => true,
            'modules' => $modules,
            'default_home' => $modules->firstWhere('is_default_home', true),
        ]);
    }

    /**
     * GET /api/bootstrap
     * Single boot call for Host Shell: active modules, default home, and active extensions.
     */
    public function bootstrap()
    {
        $modules = ModuleRegistry::active()
            ->select(self::PUBLIC_MODULE_FIELDS)
            ->get();

        $extensions = ExtensionRegistry::active()
            ->select(['id', 'identifier', 'name', 'is_active'])
            ->get();

        return response()->json([
            'success' => true,
            'modules' => $modules,
            'default_home' => $modules->firstWhere('is_default_home', true),
            'extensions' => $extensions,
        ]);
    }

    /**
     * GET /api/health
     */
    public function health()
    {
        $status = [
            'kernel' => 'healthy',
            'php_version' => PHP_VERSION,
            'timestamp' => now()->toIso8601String(),
            'database' => 'disconnected',
            'redis' => 'disconnected',
        ];

        try {
            DB::connection()->getPdo();
            $status['database'] = 'connected';
        } catch (\Throwable $e) {
            Log::error('Health check database error: ' . $e->getMessage());
            $status['database'] = config('app.debug') ? 'error: ' . $e->getMessage() : 'error';
        }

        try {
            Redis::ping();
            $status['redis'] = 'connected';
        } catch (\Throwable $e) {
            Log::error('Health check redis error: ' . $e->getMessage());
            $status['redis'] = config('app.debug') ? 'error: ' . $e->getMessage() : 'error';
        }

        $isOk = $status['database'] === 'connected' && $status['redis'] === 'connected';

        return response()->json([
            'status' => $isOk ? 'ok' : 'degraded',
            'checks' => $status,
        ], $isOk ? 200 : 503);
    }
}
