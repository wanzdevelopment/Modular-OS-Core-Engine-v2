<?php

use Extensions\Cams\Controllers\CamsAuthController;
use Illuminate\Support\Facades\Route;

/*
|--------------------------------------------------------------------------
| CAMS Extension API Routes
|--------------------------------------------------------------------------
| Tự động được nạp bởi ExtensionServiceProvider với prefix /api/extensions/cams
*/

$rateLimit = max(1, (int) config('modular.cams.login_rate_limit_per_minute', 10));

Route::post('/login', [CamsAuthController::class, 'login'])->middleware("throttle:{$rateLimit},1,cams-login");
Route::post('/refresh', [CamsAuthController::class, 'refresh'])->middleware('throttle:30,1,cams-refresh');

Route::middleware(['cams.auth'])->group(function () {
    Route::get('/me', [CamsAuthController::class, 'me']);
    Route::post('/logout', [CamsAuthController::class, 'logout']);
    Route::post('/profile/update', [CamsAuthController::class, 'updateProfile']);
    Route::post('/password', [CamsAuthController::class, 'changePassword'])->middleware('throttle:10,1,cams-password');
});
