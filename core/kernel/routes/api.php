<?php

use App\Http\Controllers\CoreAdminController;
use App\Http\Controllers\EventBusController;
use App\Http\Controllers\ModuleRegistryController;
use App\Http\Controllers\SiteSettingsController;
use App\Http\Controllers\UserAdminController;
use App\Http\Middleware\GatekeeperMiddleware;
use Illuminate\Support\Facades\Route;

/*
|--------------------------------------------------------------------------
| Modular-OS v2 Microkernel API Routes
|--------------------------------------------------------------------------
| Real-time SSE streaming (/api/core/events/stream) is served by core/realtime-gateway.
*/

// 1. HEALTH CHECK & BOOTSTRAP DISCOVERY (Public)
Route::get('/health', [ModuleRegistryController::class, 'health']);
Route::get('/bootstrap', [ModuleRegistryController::class, 'bootstrap']);

// 1b. SINGLE-USE SSE TICKET & SCOPED MODULE TOKEN (CAMS JWT required)
Route::post('/events/ticket', [EventBusController::class, 'issueSseTicket'])
    ->middleware(['cams.auth', 'throttle:30,1,sse-ticket']);
Route::post('/modules/{moduleId}/token', [ModuleRegistryController::class, 'issueModuleToken'])
    ->middleware(['cams.auth', 'throttle:30,1,module-token']);

// 2. ZERO-TRUST M2M EVENT BUS GATEWAY (HMAC + Timestamp + Nonce)
Route::middleware([GatekeeperMiddleware::class])->group(function () {
    Route::post('/event-bus/publish', [EventBusController::class, 'publish']);
});

// 3a. READ-ONLY OBSERVABILITY (admin + super_admin)
Route::prefix('admin')->middleware(['cams.auth', 'role:super_admin,admin', 'throttle:120,1,admin-api'])->group(function () {
    Route::get('/modules/health', [CoreAdminController::class, 'probeModuleHealth']);
    Route::get('/event-bus/logs', [CoreAdminController::class, 'getEventLogs']);
    Route::get('/audit-logs', [CoreAdminController::class, 'getAuditLogs']);
});

// 3b. CORE ADMIN ENDPOINTS (CAMS JWT + super_admin RBAC only)
Route::prefix('admin')->middleware(['cams.auth', 'role:super_admin', 'throttle:120,1,admin-api'])->group(function () {
    Route::get('/modules', [CoreAdminController::class, 'listModules']);
    Route::post('/modules/import-manifest', [CoreAdminController::class, 'importManifest']);
    Route::post('/modules', [CoreAdminController::class, 'storeModule']);
    Route::put('/modules/{id}', [CoreAdminController::class, 'updateModule']);
    Route::delete('/modules/{id}', [CoreAdminController::class, 'deleteModule']);
    Route::put('/modules/{id}/toggle', [CoreAdminController::class, 'toggleModule']);
    Route::put('/modules/{id}/set-home', [CoreAdminController::class, 'setDefaultHome']);
    Route::put('/modules/{id}/unset-home', [CoreAdminController::class, 'unsetDefaultHome']);
    Route::post('/modules/{id}/rotate-secret', [CoreAdminController::class, 'rotateSecret']);

    Route::get('/extensions', [CoreAdminController::class, 'listExtensions']);
    Route::post('/extensions', [CoreAdminController::class, 'storeExtension']);
    Route::put('/extensions/{id}/toggle', [CoreAdminController::class, 'toggleExtension']);
    Route::delete('/extensions/{id}', [CoreAdminController::class, 'deleteExtension']);

    Route::get('/users', [UserAdminController::class, 'index']);
    Route::post('/users', [UserAdminController::class, 'store']);
    Route::put('/users/{id}', [UserAdminController::class, 'update']);
    Route::delete('/users/{id}', [UserAdminController::class, 'destroy']);

    Route::get('/site-settings', [SiteSettingsController::class, 'show']);
    Route::put('/site-settings', [SiteSettingsController::class, 'update']);
});
