<?php

namespace Extensions\NotificationCenter\Controllers;

use App\Services\EventBusService;
use Illuminate\Http\Request;
use Illuminate\Routing\Controller;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Facades\Redis;
use Illuminate\Support\Str;

/**
 * NotificationController: Quản lý thông báo người dùng thời gian thực
 */
class NotificationController extends Controller
{
    public const NOTIFICATIONS_KEY = 'modular_os_user_notifications';

    public function __construct(protected EventBusService $eventBus)
    {
    }

    /**
     * GET /api/extensions/notifications
     */
    public function index(Request $request)
    {
        try {
            $rawList = Redis::lrange(self::NOTIFICATIONS_KEY, 0, 19);
            $notifications = array_values(array_filter(
                array_map(static fn($item) => json_decode($item, true), $rawList ?: [])
            ));
        } catch (\Throwable $e) {
            Log::warning('NotificationCenter read error: ' . $e->getMessage());
            $notifications = [];
        }

        return response()->json([
            'success' => true,
            'notifications' => $notifications,
        ]);
    }

    /**
     * POST /api/extensions/notifications/send
     */
    public function send(Request $request)
    {
        $validated = $request->validate([
            'title' => 'required|string|max:150',
            'message' => 'required|string|max:2000',
            'type' => 'nullable|string|in:info,success,warning,error',
        ]);

        $item = [
            'id' => (string) Str::uuid(),
            'title' => $validated['title'],
            'message' => $validated['message'],
            'type' => $validated['type'] ?? 'info',
            'timestamp' => now()->toIso8601String(),
        ];

        try {
            Redis::lpush(self::NOTIFICATIONS_KEY, json_encode($item));
            Redis::ltrim(self::NOTIFICATIONS_KEY, 0, 49);

            // Route through EventBusService so clients on MAIN_CHANNEL receive NOTIFICATION_SENT reliably.
            $this->eventBus->publish('NOTIFICATION_SENT', $item, 'notification-center');
        } catch (\Throwable $e) {
            Log::error('NotificationCenter send error: ' . $e->getMessage());
            return response()->json([
                'success' => false,
                'message' => 'Không thể phát thông báo lúc này.',
            ], 503);
        }

        return response()->json([
            'success' => true,
            'notification' => $item,
        ]);
    }
}
