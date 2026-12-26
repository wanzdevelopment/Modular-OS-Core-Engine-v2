<?php

use Extensions\NotificationCenter\Controllers\NotificationController;
use Illuminate\Support\Facades\Route;

/*
|--------------------------------------------------------------------------
| Notification Center Extension API Routes
|--------------------------------------------------------------------------
| Prefix: /api/extensions/notifications
*/

Route::middleware(['cams.auth'])->group(function () {
    Route::get('/', [NotificationController::class, 'index']);
    Route::post('/read-all', [NotificationController::class, 'markAllRead']);
    Route::post('/{id}/read', [NotificationController::class, 'markRead'])->whereNumber('id');
});

Route::middleware(['cams.auth', 'role:super_admin,admin'])->post('/send', [NotificationController::class, 'send']);
