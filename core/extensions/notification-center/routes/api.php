<?php

use Extensions\NotificationCenter\Controllers\NotificationController;
use Illuminate\Support\Facades\Route;

/*
|--------------------------------------------------------------------------
| Notification Center Extension API Routes
|--------------------------------------------------------------------------
| Tự động được nạp bởi ExtensionServiceProvider với prefix /api/extensions/notifications
*/

Route::middleware(['cams.auth'])->get('/', [NotificationController::class, 'index']);
Route::middleware(['cams.auth', 'role:super_admin,admin'])->post('/send', [NotificationController::class, 'send']);
