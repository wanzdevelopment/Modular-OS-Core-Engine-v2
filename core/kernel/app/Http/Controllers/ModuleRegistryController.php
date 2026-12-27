<?php

namespace App\Http\Controllers;

use App\Models\ExtensionRegistry;
use App\Models\ModuleRegistry;
use App\Models\SiteSetting;
use App\Models\User;
use App\Services\JwtTokenService;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Facades\Redis;

/**
 * ModuleRegistryController: Public discovery, bootstrap payload, and health checks.
 */
class ModuleRegistryController extends Controller
{
    public function __construct(protected JwtTokenService $jwt)
    {
    }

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

    private function resolveOptionalUser(Request $request): ?User
    {
        $token = '';
        $authHeader = $request->header('Authorization');
        if ($authHeader && str_starts_with($authHeader, 'Bearer ')) {
            $token = trim(substr($authHeader, 7));
        } else {
            $cookieName = (string) config('modular.cookies.access_name', 'mos_access_token');
            $cookieVal = $request->cookie($cookieName);
            if (is_string($cookieVal) && $cookieVal !== '') {
                $token = $cookieVal;
            }
        }

        return $token !== '' ? $this->jwt->resolveActiveUser($token) : null;
    }

    /**
     * GET /api/bootstrap
     * Single boot call for Host Shell: hides private modules and internal nav from unauthenticated guests.
     */
    public function bootstrap(Request $request)
    {
        $user = $this->resolveOptionalUser($request);
        $allActive = ModuleRegistry::active()
            ->select(self::PUBLIC_MODULE_FIELDS)
            ->get();

        $rawDefaultHome = $allActive->firstWhere('is_default_home', true);

        if ($user === null) {
            $modules = $allActive->filter(static fn($m) => !$m->requires_auth)->values();
            $defaultHome = $rawDefaultHome
                ? ($rawDefaultHome->requires_auth
                    ? [
                        'id' => $rawDefaultHome->id,
                        'module_id' => $rawDefaultHome->module_id,
                        'name' => $rawDefaultHome->name,
                        'requires_auth' => true,
                        'is_default_home' => true,
                    ]
                    : $rawDefaultHome)
                : null;
        } else {
            $modules = $allActive;
            $defaultHome = $rawDefaultHome;
        }

        $extQuery = ExtensionRegistry::active()
            ->select(['id', 'identifier', 'name', 'slot', 'entry_url', 'is_active']);
        if ($user === null) {
            $extQuery->where('identifier', '!=', 'notification-center');
        }
        $extensions = $extQuery->get();

        $site = SiteSetting::getConfig();
        if ($user === null && isset($site['public_nav']) && is_array($site['public_nav'])) {
            $visibleIds = $modules->pluck('module_id')->all();
            $site['public_nav'] = array_values(array_filter(
                $site['public_nav'],
                static fn($item) => is_array($item) && in_array($item['module_id'] ?? '', $visibleIds, true)
            ));
        }

        return response()->json([
            'success' => true,
            'modules' => $modules,
            'default_home' => $defaultHome,
            'extensions' => $extensions,
            'site' => $site,
        ]);
    }

    /**
     * GET /api/health
     * Returns minimal status publicly; detailed diagnostics require admin/super_admin.
     */
    public function health(Request $request)
    {
        $status = [
            'kernel' => 'healthy',
            'php_version' => PHP_VERSION,
            'timestamp' => now()->toIso8601String(),
            'database' => 'disconnected',
            'database_driver' => DB::connection()->getDriverName(),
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
        $payload = ['status' => $isOk ? 'ok' : 'degraded'];

        $user = $this->resolveOptionalUser($request);
        if ($user && in_array($user->global_role, ['super_admin', 'admin'], true)) {
            $payload['checks'] = $status;
        }

        return response()->json($payload, $isOk ? 200 : 503);
    }

    /**
     * POST /api/modules/{moduleId}/token
     * Issues a short-lived audience-scoped JWT for a sandboxed private module iframe.
     */
    public function issueModuleToken(Request $request, string $moduleId)
    {
        if (!preg_match('/^[a-z0-9][a-z0-9\-_]*$/', $moduleId)) {
            return response()->json(['success' => false, 'message' => 'Invalid module ID.'], 422);
        }

        $module = ModuleRegistry::active()->where('module_id', $moduleId)->first();
        if (!$module) {
            return response()->json(['success' => false, 'message' => 'Active module not found.'], 404);
        }

        /** @var User $user */
        $user = $request->user();
        $issued = $this->jwt->issueModuleToken($user, $moduleId, 300);

        return response()->json([
            'success' => true,
            'module_id' => $moduleId,
            'token' => $issued['token'],
            'expires_in' => $issued['expires_in'],
        ]);
    }
}
