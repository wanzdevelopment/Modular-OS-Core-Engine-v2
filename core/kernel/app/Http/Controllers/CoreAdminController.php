<?php

namespace App\Http\Controllers;

use App\Http\Middleware\CheckExtensionActiveMiddleware;
use App\Models\AuditLog;
use App\Models\ExtensionRegistry;
use App\Models\ModuleRegistry;
use App\Services\EventBusService;
use Closure;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Http;
use Symfony\Component\HttpFoundation\Response;

/**
 * CoreAdminController: Quản trị hạt nhân Lõi Microkernel (Modular-OS)
 * Yêu cầu middleware cams.auth + role:super_admin.
 */
class CoreAdminController extends Controller
{
    private const PROTECTED_EXTENSIONS = ['cams'];

    protected EventBusService $eventBus;

    public function __construct(EventBusService $eventBus)
    {
        $this->eventBus = $eventBus;
    }

    // =========================================================================
    // HELPERS
    // =========================================================================

    private function generateModuleSecret(): string
    {
        return 'mos_' . bin2hex(random_bytes(24));
    }

    private function makeSecretPreview(string $secret): string
    {
        if (strlen($secret) <= 12) {
            return str_repeat('*', strlen($secret));
        }

        return substr($secret, 0, 8) . '...' . substr($secret, -4);
    }

    /**
     * Strictly validate remote_entry_url to prevent javascript:/data: XSS and untrusted remote loads.
     */
    private function validateSafeEntryUrl(string $attribute, mixed $value, Closure $fail): void
    {
        if (!is_string($value) || trim($value) === '') {
            $fail("Trường {$attribute} không hợp lệ.");
            return;
        }

        $url = trim($value);

        if (preg_match('/[\x00-\x1F\x7F]/', $url) || str_contains($url, '..') || str_starts_with($url, '//')) {
            $fail("Đường dẫn {$attribute} chứa ký tự hoặc cấu trúc không an toàn.");
            return;
        }

        if (str_starts_with($url, '/')) {
            if (!preg_match('#^/modules/[a-zA-Z0-9._/\-]+$#', $url)) {
                $fail("Đường dẫn tương đối {$attribute} phải bắt đầu bằng /modules/ và chỉ chứa ký tự hợp lệ.");
            }
            return;
        }

        $parts = parse_url($url);
        if (!$parts || empty($parts['scheme']) || empty($parts['host'])) {
            $fail("Đường dẫn {$attribute} không hợp lệ.");
            return;
        }

        $scheme = strtolower($parts['scheme']);
        if (!in_array($scheme, ['http', 'https'], true)) {
            $fail("Scheme [{$scheme}] không được phép trong {$attribute}.");
            return;
        }

        $origin = $scheme . '://' . strtolower($parts['host']) . (isset($parts['port']) ? ':' . $parts['port'] : '');
        $allowedOrigins = config('modular.security.allowed_module_origins', []);

        if (!in_array($origin, $allowedOrigins, true)) {
            $fail("Origin [{$origin}] không nằm trong danh sách ALLOWED_MODULE_ORIGINS.");
        }
    }

    /**
     * SSRF-safe validation for internal/allowlisted module backend_url and health_url.
     */
    private function isBackendUrlSafe(string $url): ?string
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

        // Guard against DNS records resolving to loopback, link-local metadata, or unspecified IPs.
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

    private function validateSafeBackendUrl(string $attribute, mixed $value, Closure $fail): void
    {
        if ($value === null || (is_string($value) && trim($value) === '')) {
            return;
        }
        if (!is_string($value)) {
            $fail("Field {$attribute} must be a string URL.");
            return;
        }

        $error = $this->isBackendUrlSafe(trim($value));
        if ($error !== null) {
            $fail("Invalid {$attribute}: {$error}.");
        }
    }

    private function normalizeOptionalUrl(mixed $value): ?string
    {
        if (!is_string($value)) {
            return null;
        }
        $trimmed = trim($value);
        return $trimmed === '' ? null : $trimmed;
    }

    // =========================================================================
    // 1. MODULES REGISTRY CRUD, MANIFEST IMPORT, HEALTH, TOGGLE & ROTATION
    // =========================================================================

    /**
     * GET /api/admin/modules
     */
    public function listModules()
    {
        $modules = ModuleRegistry::orderBy('id', 'desc')->get();
        return response()->json([
            'success' => true,
            'modules' => $modules,
        ]);
    }

    /**
     * POST /api/admin/modules
     */
    public function storeModule(Request $request)
    {
        $urlRule = fn(string $attribute, mixed $value, Closure $fail) => $this->validateSafeEntryUrl($attribute, $value, $fail);
        $backendRule = fn(string $attribute, mixed $value, Closure $fail) => $this->validateSafeBackendUrl($attribute, $value, $fail);

        $validated = $request->validate([
            'module_id' => ['required', 'string', 'max:100', 'regex:/^[a-z0-9][a-z0-9\-_]*$/', 'unique:modules_registry,module_id'],
            'name' => ['required', 'string', 'max:150'],
            'frontend_type' => ['nullable', 'in:federation,web-component,iframe'],
            'url' => ['required_without:remote_entry_url', 'nullable', 'string', 'max:500', $urlRule],
            'remote_entry_url' => ['required_without:url', 'nullable', 'string', 'max:500', $urlRule],
            'backend_url' => ['nullable', 'string', 'max:500', $backendRule],
            'health_url' => ['nullable', 'string', 'max:500', $backendRule],
            'secret_key' => ['nullable', 'string', 'min:16', 'max:255'],
            'requires_auth' => ['boolean'],
            'is_active' => ['boolean'],
            'is_default_home' => ['boolean'],
            'allowed_events' => ['nullable', 'array'],
            'allowed_events.*' => ['string', 'max:100'],
            'allowed_scopes' => ['nullable', 'array'],
            'allowed_scopes.*' => ['in:public,user,admin'],
        ]);

        $url = trim((string) ($validated['remote_entry_url'] ?? $validated['url'] ?? ''));
        $plainSecret = !empty($validated['secret_key'])
            ? (string) $validated['secret_key']
            : $this->generateModuleSecret();

        $module = DB::transaction(function () use ($validated, $url, $plainSecret) {
            if (!empty($validated['is_default_home'])) {
                ModuleRegistry::query()->update(['is_default_home' => false]);
            }

            return ModuleRegistry::create([
                'module_id' => $validated['module_id'],
                'name' => $validated['name'],
                'frontend_type' => $validated['frontend_type'] ?? 'iframe',
                'remote_entry_url' => $url,
                'backend_url' => $this->normalizeOptionalUrl($validated['backend_url'] ?? null),
                'health_url' => $this->normalizeOptionalUrl($validated['health_url'] ?? null),
                'secret_key_encrypted' => $plainSecret,
                'secret_key_preview' => $this->makeSecretPreview($plainSecret),
                'requires_auth' => $validated['requires_auth'] ?? false,
                'is_active' => $validated['is_active'] ?? true,
                'is_default_home' => $validated['is_default_home'] ?? false,
                'allowed_events' => array_key_exists('allowed_events', $validated) ? $validated['allowed_events'] : null,
                'allowed_scopes' => array_key_exists('allowed_scopes', $validated) ? $validated['allowed_scopes'] : null,
            ]);
        });

        AuditLog::record($request, 'module.created', 'module', $module->module_id, [
            'frontend_type' => $module->frontend_type,
            'has_backend' => !empty($module->backend_url),
        ]);

        $this->eventBus->publish(
            'MODULE_REGISTERED',
            [
                'module_id' => $module->module_id,
                'name' => $module->name,
                'url' => $module->url,
            ],
            'core-admin'
        );

        return response()->json([
            'success' => true,
            'message' => "Module [{$module->name}] đã được đăng ký thành công. Hãy lưu lại khóa bí mật (chỉ hiển thị một lần).",
            'module' => $module,
            'issued_secret' => $plainSecret,
        ], Response::HTTP_CREATED);
    }

    /**
     * POST /api/admin/modules/import-manifest
     * Upsert a module directly from its manifest.json without overwriting existing secrets.
     */
    public function importManifest(Request $request)
    {
        $urlRule = fn(string $attribute, mixed $value, Closure $fail) => $this->validateSafeEntryUrl($attribute, $value, $fail);
        $backendRule = fn(string $attribute, mixed $value, Closure $fail) => $this->validateSafeBackendUrl($attribute, $value, $fail);

        $validated = $request->validate([
            'module_id' => ['required', 'string', 'max:100', 'regex:/^[a-z0-9][a-z0-9\-_]*$/'],
            'name' => ['required', 'string', 'max:150'],
            'frontend_type' => ['nullable', 'in:federation,web-component,iframe'],
            'remote_entry_url' => ['required', 'string', 'max:500', $urlRule],
            'backend_url' => ['nullable', 'string', 'max:500', $backendRule],
            'health_url' => ['nullable', 'string', 'max:500', $backendRule],
            'requires_auth' => ['nullable', 'boolean'],
            'is_active' => ['nullable', 'boolean'],
            'events' => ['nullable', 'array'],
            'events.emits' => ['nullable', 'array'],
            'events.emits.*' => ['string', 'max:100'],
            'allowed_events' => ['nullable', 'array'],
            'allowed_events.*' => ['string', 'max:100'],
            'allowed_scopes' => ['nullable', 'array'],
            'allowed_scopes.*' => ['in:public,user,admin'],
        ]);

        $allowedEvents = null;
        if (isset($validated['events']) && array_key_exists('emits', $validated['events'])) {
            $allowedEvents = $validated['events']['emits'];
        } elseif (array_key_exists('allowed_events', $validated)) {
            $allowedEvents = $validated['allowed_events'];
        }

        $attributes = [
            'name' => $validated['name'],
            'frontend_type' => $validated['frontend_type'] ?? 'iframe',
            'remote_entry_url' => trim((string) $validated['remote_entry_url']),
            'backend_url' => $this->normalizeOptionalUrl($validated['backend_url'] ?? null),
            'health_url' => $this->normalizeOptionalUrl($validated['health_url'] ?? null),
            'requires_auth' => $validated['requires_auth'] ?? false,
            'is_active' => $validated['is_active'] ?? true,
            'allowed_events' => $allowedEvents,
        ];
        if (array_key_exists('allowed_scopes', $validated)) {
            $attributes['allowed_scopes'] = $validated['allowed_scopes'];
        }

        $existing = ModuleRegistry::where('module_id', $validated['module_id'])->first();
        if ($existing) {
            $existing->update($attributes);
            AuditLog::record($request, 'module.imported', 'module', $existing->module_id, ['mode' => 'updated']);
            $this->eventBus->publish('MODULE_UPDATED', ['module_id' => $existing->module_id], 'core-admin');

            return response()->json([
                'success' => true,
                'action' => 'updated',
                'message' => "Manifest updated existing module [{$existing->module_id}]. Secret unchanged.",
                'module' => $existing->fresh(),
            ]);
        }

        $plainSecret = $this->generateModuleSecret();
        $module = ModuleRegistry::create(array_merge($attributes, [
            'module_id' => $validated['module_id'],
            'secret_key_encrypted' => $plainSecret,
            'secret_key_preview' => $this->makeSecretPreview($plainSecret),
            'is_default_home' => false,
        ]));

        AuditLog::record($request, 'module.imported', 'module', $module->module_id, ['mode' => 'created']);
        $this->eventBus->publish(
            'MODULE_REGISTERED',
            [
                'module_id' => $module->module_id,
                'name' => $module->name,
                'url' => $module->url,
            ],
            'core-admin'
        );

        return response()->json([
            'success' => true,
            'action' => 'created',
            'message' => "Manifest registered module [{$module->module_id}]. Save the issued secret now.",
            'module' => $module,
            'issued_secret' => $plainSecret,
        ], Response::HTTP_CREATED);
    }

    /**
     * GET /api/admin/modules/health
     * Probe each active module's configured health_url with SSRF re-check and latency measurement.
     */
    public function probeModuleHealth()
    {
        $modules = ModuleRegistry::orderBy('id', 'asc')->get();
        $results = [];

        foreach ($modules as $m) {
            $entry = [
                'module_id' => $m->module_id,
                'name' => $m->name,
                'is_active' => $m->is_active,
                'health_url' => $m->health_url,
                'status' => 'static',
                'http_status' => null,
                'latency_ms' => null,
                'error' => null,
            ];

            if (!$m->is_active) {
                $entry['status'] = 'disabled';
            } elseif (!empty($m->health_url)) {
                $ssrfError = $this->isBackendUrlSafe((string) $m->health_url);
                if ($ssrfError !== null) {
                    $entry['status'] = 'unhealthy';
                    $entry['error'] = "Blocked URL: {$ssrfError}";
                } else {
                    $start = hrtime(true);
                    try {
                        $resp = Http::withoutRedirecting()
                            ->timeout(2)
                            ->connectTimeout(1)
                            ->withOptions(['curl' => [CURLOPT_MAXFILESIZE => 65536]])
                            ->acceptJson()
                            ->get((string) $m->health_url);
                        $entry['latency_ms'] = (int) round((hrtime(true) - $start) / 1_000_000);
                        $entry['http_status'] = $resp->status();
                        $entry['status'] = $resp->successful() ? 'healthy' : 'unhealthy';
                    } catch (\Throwable $e) {
                        $entry['latency_ms'] = (int) round((hrtime(true) - $start) / 1_000_000);
                        $entry['status'] = 'unhealthy';
                        $entry['error'] = substr($e->getMessage(), 0, 120);
                    }
                }
            }

            $results[] = $entry;
        }

        return response()->json([
            'success' => true,
            'probed_at' => now()->toIso8601String(),
            'modules' => $results,
        ]);
    }

    /**
     * PUT /api/admin/modules/{id}
     */
    public function updateModule(Request $request, $id)
    {
        $module = ModuleRegistry::findOrFail($id);
        $urlRule = fn(string $attribute, mixed $value, Closure $fail) => $this->validateSafeEntryUrl($attribute, $value, $fail);
        $backendRule = fn(string $attribute, mixed $value, Closure $fail) => $this->validateSafeBackendUrl($attribute, $value, $fail);

        $validated = $request->validate([
            'name' => ['sometimes', 'required', 'string', 'max:150'],
            'frontend_type' => ['sometimes', 'required', 'in:federation,web-component,iframe'],
            'url' => ['sometimes', 'nullable', 'string', 'max:500', $urlRule],
            'remote_entry_url' => ['sometimes', 'nullable', 'string', 'max:500', $urlRule],
            'backend_url' => ['sometimes', 'nullable', 'string', 'max:500', $backendRule],
            'health_url' => ['sometimes', 'nullable', 'string', 'max:500', $backendRule],
            'secret_key' => ['sometimes', 'nullable', 'string', 'min:16', 'max:255'],
            'requires_auth' => ['sometimes', 'boolean'],
            'is_active' => ['sometimes', 'boolean'],
            'allowed_events' => ['sometimes', 'nullable', 'array'],
            'allowed_events.*' => ['string', 'max:100'],
            'allowed_scopes' => ['sometimes', 'nullable', 'array'],
            'allowed_scopes.*' => ['in:public,user,admin'],
        ]);

        $updates = [];
        foreach (['name', 'frontend_type', 'requires_auth', 'is_active', 'allowed_events', 'allowed_scopes'] as $field) {
            if (array_key_exists($field, $validated)) {
                $updates[$field] = $validated[$field];
            }
        }

        if (array_key_exists('backend_url', $validated)) {
            $updates['backend_url'] = $this->normalizeOptionalUrl($validated['backend_url']);
        }
        if (array_key_exists('health_url', $validated)) {
            $updates['health_url'] = $this->normalizeOptionalUrl($validated['health_url']);
        }

        if (!empty($validated['remote_entry_url'])) {
            $updates['remote_entry_url'] = trim((string) $validated['remote_entry_url']);
        } elseif (!empty($validated['url'])) {
            $updates['remote_entry_url'] = trim((string) $validated['url']);
        }

        $issuedSecret = null;
        if (!empty($validated['secret_key'])) {
            $issuedSecret = (string) $validated['secret_key'];
            $updates['secret_key_encrypted'] = $issuedSecret;
            $updates['secret_key_preview'] = $this->makeSecretPreview($issuedSecret);
        }

        $module->update($updates);
        AuditLog::record($request, 'module.updated', 'module', $module->module_id, [
            'fields' => array_keys($updates),
        ]);

        $this->eventBus->publish(
            'MODULE_UPDATED',
            ['module_id' => $module->module_id],
            'core-admin'
        );

        $response = [
            'success' => true,
            'message' => "Module [{$module->name}] đã được cập nhật.",
            'module' => $module->fresh(),
        ];

        if ($issuedSecret !== null) {
            $response['issued_secret'] = $issuedSecret;
        }

        return response()->json($response);
    }

    /**
     * POST /api/admin/modules/{id}/rotate-secret
     */
    public function rotateSecret(Request $request, $id)
    {
        $module = ModuleRegistry::findOrFail($id);
        $newSecret = $this->generateModuleSecret();

        $module->secret_key_encrypted = $newSecret;
        $module->secret_key_preview = $this->makeSecretPreview($newSecret);
        $module->save();

        AuditLog::record($request, 'module.secret_rotated', 'module', $module->module_id);

        $this->eventBus->publish(
            'MODULE_SECRET_ROTATED',
            ['module_id' => $module->module_id],
            'core-admin'
        );

        return response()->json([
            'success' => true,
            'message' => "Đã xoay khóa bí mật cho module [{$module->name}]. Hãy lưu lại khóa mới ngay.",
            'module' => $module,
            'issued_secret' => $newSecret,
        ]);
    }

    /**
     * DELETE /api/admin/modules/{id}
     */
    public function deleteModule(Request $request, $id)
    {
        $module = ModuleRegistry::findOrFail($id);
        $moduleId = $module->module_id;
        $moduleName = $module->name;

        $module->delete();
        AuditLog::record($request, 'module.deleted', 'module', $moduleId);

        $this->eventBus->publish(
            'MODULE_DELETED',
            ['module_id' => $moduleId],
            'core-admin'
        );

        return response()->json([
            'success' => true,
            'message' => "Module [{$moduleName}] đã được gỡ bỏ khỏi hệ sinh thái.",
        ]);
    }

    /**
     * PUT /api/admin/modules/{id}/toggle
     */
    public function toggleModule(Request $request, $id)
    {
        $module = ModuleRegistry::findOrFail($id);
        $module->is_active = !$module->is_active;

        if (!$module->is_active && $module->is_default_home) {
            $module->is_default_home = false;
        }

        $module->save();
        AuditLog::record($request, 'module.toggled', 'module', $module->module_id, [
            'is_active' => $module->is_active,
        ]);

        $this->eventBus->publish(
            'MODULE_STATUS_CHANGED',
            [
                'module_id' => $module->module_id,
                'is_active' => $module->is_active,
            ],
            'core-admin'
        );

        return response()->json([
            'success' => true,
            'message' => "Module [{$module->name}] hiện đang " . ($module->is_active ? 'BẬT' : 'TẮT'),
            'module' => $module,
        ]);
    }

    /**
     * PUT /api/admin/modules/{id}/set-home
     */
    public function setDefaultHome(Request $request, $id)
    {
        $targetModule = ModuleRegistry::findOrFail($id);

        if (!$targetModule->is_active) {
            return response()->json([
                'success' => false,
                'message' => 'Không thể đặt module đã bị tắt làm Trang chủ.',
            ], Response::HTTP_BAD_REQUEST);
        }

        DB::transaction(function () use ($id, $targetModule) {
            ModuleRegistry::where('id', '!=', $id)->update(['is_default_home' => false]);

            $targetModule->is_default_home = true;
            $targetModule->save();
        });

        AuditLog::record($request, 'module.home_changed', 'module', $targetModule->module_id, ['is_default_home' => true]);

        $this->eventBus->publish(
            'MODULE_HOME_CHANGED',
            ['module_id' => $targetModule->module_id],
            'core-admin'
        );

        return response()->json([
            'success' => true,
            'message' => "Đã đặt module [{$targetModule->name}] làm Trang chủ mặc định.",
            'module' => $targetModule,
        ]);
    }

    /**
     * PUT /api/admin/modules/{id}/unset-home
     */
    public function unsetDefaultHome(Request $request, $id)
    {
        $targetModule = ModuleRegistry::findOrFail($id);
        $targetModule->is_default_home = false;
        $targetModule->save();

        AuditLog::record($request, 'module.home_changed', 'module', $targetModule->module_id, ['is_default_home' => false]);

        $this->eventBus->publish(
            'MODULE_HOME_CHANGED',
            ['module_id' => null],
            'core-admin'
        );

        return response()->json([
            'success' => true,
            'message' => 'Đã hủy Trang chủ riêng. Hệ thống trở về Cổng tổng Portal Hub.',
            'module' => $targetModule,
        ]);
    }

    // =========================================================================
    // 2. EXTENSIONS MANAGEMENT CRUD & TOGGLE
    // =========================================================================

    /**
     * GET /api/admin/extensions
     */
    public function listExtensions()
    {
        $extensions = ExtensionRegistry::orderBy('id', 'asc')->get();
        return response()->json([
            'success' => true,
            'extensions' => $extensions,
        ]);
    }

    /**
     * POST /api/admin/extensions
     */
    public function storeExtension(Request $request)
    {
        $entryRule = fn(string $attribute, mixed $value, Closure $fail) => ($value === null || (is_string($value) && trim($value) === ''))
            ? null
            : $this->validateSafeEntryUrl($attribute, $value, $fail);

        $validated = $request->validate([
            'identifier' => 'required|string|max:100|regex:/^[a-z0-9][a-z0-9\-_]*$/|unique:extensions_registry,identifier',
            'name' => 'required|string|max:150',
            'slot' => 'nullable|in:header-right,global-overlay,workspace-banner',
            'entry_url' => ['nullable', 'string', 'max:500', $entryRule],
            'is_active' => 'boolean',
        ]);

        $extension = ExtensionRegistry::create([
            'identifier' => $validated['identifier'],
            'name' => $validated['name'],
            'slot' => $validated['slot'] ?? null,
            'entry_url' => $this->normalizeOptionalUrl($validated['entry_url'] ?? null),
            'is_active' => $validated['is_active'] ?? true,
        ]);

        AuditLog::record($request, 'extension.created', 'extension', $extension->identifier);

        $this->eventBus->publish(
            'EXTENSION_REGISTERED',
            ['identifier' => $extension->identifier],
            'core-admin'
        );

        return response()->json([
            'success' => true,
            'message' => "Tiện ích lõi [{$extension->name}] đã được đăng ký thành công.",
            'extension' => $extension,
        ], Response::HTTP_CREATED);
    }

    /**
     * PUT /api/admin/extensions/{id}/toggle
     */
    public function toggleExtension(Request $request, $id)
    {
        $extension = ExtensionRegistry::findOrFail($id);

        if ($extension->is_active && in_array($extension->identifier, self::PROTECTED_EXTENSIONS, true)) {
            return response()->json([
                'success' => false,
                'error_code' => 'PROTECTED_EXTENSION',
                'message' => "Core extension [{$extension->identifier}] cannot be disabled because it powers authentication.",
            ], Response::HTTP_UNPROCESSABLE_ENTITY);
        }

        $extension->is_active = !$extension->is_active;
        $extension->save();
        Cache::forget(CheckExtensionActiveMiddleware::CACHE_PREFIX . $extension->identifier);

        AuditLog::record($request, 'extension.toggled', 'extension', $extension->identifier, [
            'is_active' => $extension->is_active,
        ]);

        $this->eventBus->publish(
            'EXTENSION_STATUS_CHANGED',
            [
                'identifier' => $extension->identifier,
                'is_active' => $extension->is_active,
            ],
            'core-admin'
        );

        return response()->json([
            'success' => true,
            'message' => "Tiện ích [{$extension->name}] hiện đang " . ($extension->is_active ? 'BẬT' : 'TẮT'),
            'extension' => $extension,
        ]);
    }

    /**
     * DELETE /api/admin/extensions/{id}
     */
    public function deleteExtension(Request $request, $id)
    {
        $extension = ExtensionRegistry::findOrFail($id);

        if (in_array($extension->identifier, self::PROTECTED_EXTENSIONS, true)) {
            return response()->json([
                'success' => false,
                'error_code' => 'PROTECTED_EXTENSION',
                'message' => "Core extension [{$extension->identifier}] cannot be deleted.",
            ], Response::HTTP_UNPROCESSABLE_ENTITY);
        }

        $identifier = $extension->identifier;
        $name = $extension->name;
        Cache::forget(CheckExtensionActiveMiddleware::CACHE_PREFIX . $identifier);
        $extension->delete();

        AuditLog::record($request, 'extension.deleted', 'extension', $identifier);

        $this->eventBus->publish(
            'EXTENSION_DELETED',
            ['identifier' => $identifier],
            'core-admin'
        );

        return response()->json([
            'success' => true,
            'message' => "Tiện ích [{$name}] đã được xóa khỏi Registry.",
        ]);
    }

    // =========================================================================
    // 3. EVENT BUS & AUDIT LOGS
    // =========================================================================

    /**
     * GET /api/admin/event-bus/logs
     */
    public function getEventLogs()
    {
        $logs = $this->eventBus->getRecentEvents(50);
        return response()->json([
            'success' => true,
            'count' => count($logs),
            'logs' => $logs,
        ]);
    }

    /**
     * GET /api/admin/audit-logs
     */
    public function getAuditLogs()
    {
        $logs = AuditLog::orderBy('id', 'desc')->limit(50)->get();
        return response()->json([
            'success' => true,
            'count' => $logs->count(),
            'logs' => $logs,
        ]);
    }
}
