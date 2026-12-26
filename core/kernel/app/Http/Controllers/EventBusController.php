<?php

namespace App\Http\Controllers;

use App\Services\EventBusService;
use Illuminate\Http\Request;
use Symfony\Component\HttpFoundation\Response;

/**
 * EventBusController: Ingests signed M2M events into Redis Pub/Sub.
 * Client SSE streaming is handled by core/realtime-gateway so Octane workers never block.
 */
class EventBusController extends Controller
{
    public function __construct(protected EventBusService $eventBus)
    {
    }

    /**
     * POST /api/event-bus/publish
     */
    public function publish(Request $request)
    {
        $validated = $request->validate([
            'event' => 'required|string|max:100',
            'payload' => 'present|array',
            'scope' => 'nullable|in:public,user,admin',
            'target_user_id' => 'nullable|integer',
        ]);

        $currentModule = $request->attributes->get('current_module');
        $sourceModuleId = $currentModule ? $currentModule->module_id : 'unknown';

        $event = $this->eventBus->publish(
            $validated['event'],
            $validated['payload'],
            $sourceModuleId,
            $validated['scope'] ?? 'public',
            isset($validated['target_user_id']) ? (int) $validated['target_user_id'] : null
        );

        return response()->json([
            'success' => true,
            'message' => "Sự kiện [{$validated['event']}] đã được phát tán qua Redis Event Bus.",
            'event' => $event,
        ], Response::HTTP_CREATED);
    }
}
