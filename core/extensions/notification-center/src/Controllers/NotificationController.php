<?php

namespace Extensions\NotificationCenter\Controllers;

use App\Models\User;
use App\Models\UserNotification;
use App\Services\EventBusService;
use Illuminate\Http\Request;
use Illuminate\Routing\Controller;
use Illuminate\Support\Facades\DB;
use Symfony\Component\HttpFoundation\Response;

/**
 * NotificationController: Per-user persistent notifications backed by MySQL + real-time Event Bus.
 */
class NotificationController extends Controller
{
    public function __construct(protected EventBusService $eventBus)
    {
    }

    /**
     * GET /api/extensions/notifications
     */
    public function index(Request $request)
    {
        $userId = $request->user()->id;

        $rows = UserNotification::where('user_id', $userId)
            ->orderBy('id', 'desc')
            ->limit(30)
            ->get();

        $unreadCount = UserNotification::where('user_id', $userId)
            ->whereNull('read_at')
            ->count();

        $notifications = $rows->map(static fn(UserNotification $n): array => [
            'id' => $n->id,
            'title' => $n->title,
            'message' => $n->message,
            'type' => $n->type,
            'read_at' => $n->read_at?->toIso8601String(),
            'timestamp' => $n->created_at?->toIso8601String(),
        ])->values()->all();

        return response()->json([
            'success' => true,
            'unread_count' => $unreadCount,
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
            'target_user_id' => 'nullable|integer|exists:users,id',
        ]);

        $type = $validated['type'] ?? 'info';
        $targetUserId = isset($validated['target_user_id']) ? (int) $validated['target_user_id'] : null;
        $now = now();

        if ($targetUserId !== null) {
            $created = UserNotification::create([
                'user_id' => $targetUserId,
                'title' => $validated['title'],
                'message' => $validated['message'],
                'type' => $type,
                'created_at' => $now,
            ]);
            $delivered = 1;
            $eventItem = [
                'id' => $created->id,
                'title' => $created->title,
                'message' => $created->message,
                'type' => $created->type,
                'timestamp' => $now->toIso8601String(),
            ];
            $this->eventBus->publish('NOTIFICATION_SENT', $eventItem, 'notification-center', 'user', $targetUserId);
        } else {
            // shortcut: per-user fan-out insert; move to broadcast table + read-receipt join when active users exceed 1,000.
            $userIds = User::where('status', 'active')->pluck('id');
            $rows = $userIds->map(static fn($uid): array => [
                'user_id' => (int) $uid,
                'title' => $validated['title'],
                'message' => $validated['message'],
                'type' => $type,
                'read_at' => null,
                'created_at' => $now,
            ])->all();

            DB::transaction(static function () use ($rows): void {
                if (!empty($rows)) {
                    UserNotification::insert($rows);
                }
            });

            $delivered = count($rows);
            $eventItem = [
                'id' => null,
                'title' => $validated['title'],
                'message' => $validated['message'],
                'type' => $type,
                'timestamp' => $now->toIso8601String(),
            ];
            $this->eventBus->publish('NOTIFICATION_SENT', $eventItem, 'notification-center', 'public');
        }

        return response()->json([
            'success' => true,
            'delivered_count' => $delivered,
            'notification' => $eventItem,
        ], Response::HTTP_CREATED);
    }

    /**
     * POST /api/extensions/notifications/{id}/read
     */
    public function markRead(Request $request, $id)
    {
        $notification = UserNotification::where('id', $id)
            ->where('user_id', $request->user()->id)
            ->first();

        if (!$notification) {
            return response()->json([
                'success' => false,
                'message' => 'Notification not found.',
            ], Response::HTTP_NOT_FOUND);
        }

        if ($notification->read_at === null) {
            $notification->read_at = now();
            $notification->save();
        }

        return response()->json([
            'success' => true,
            'id' => $notification->id,
            'read_at' => $notification->read_at?->toIso8601String(),
        ]);
    }

    /**
     * POST /api/extensions/notifications/read-all
     */
    public function markAllRead(Request $request)
    {
        $updated = UserNotification::where('user_id', $request->user()->id)
            ->whereNull('read_at')
            ->update(['read_at' => now()]);

        return response()->json([
            'success' => true,
            'updated_count' => $updated,
        ]);
    }
}
