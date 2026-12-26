<?php

namespace App\Http\Controllers;

use App\Services\EventBusService;
use App\Services\JwtTokenService;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Facades\Redis;
use Symfony\Component\HttpFoundation\Response;

/**
 * EventBusController: Ingests signed M2M events into Redis Pub/Sub with per-module ACLs,
 * and issues short-lived one-time tickets for SSE connections so JWTs never appear in URLs.
 */
class EventBusController extends Controller
{
    public const SSE_TICKET_PREFIX = 'sse:ticket:';

    public function __construct(
        protected EventBusService $eventBus,
        protected JwtTokenService $jwt
    ) {
    }

    /**
     * POST /api/event-bus/publish
     */
    public function publish(Request $request)
    {
        $validated = $request->validate([
            'event' => ['required', 'string', 'max:100', 'regex:/^[A-Za-z0-9][A-Za-z0-9_:\-\.]*$/'],
            'payload' => 'present|array',
            'scope' => 'nullable|in:public,user,admin',
            'target_user_id' => 'nullable|integer',
        ]);

        $currentModule = $request->attributes->get('current_module');
        $sourceModuleId = $currentModule ? $currentModule->module_id : 'unknown';
        $eventName = $validated['event'];
        $scope = $validated['scope'] ?? 'public';

        // Block modules from spoofing reserved kernel/system events.
        $reservedPrefixes = config('modular.event_bus.reserved_prefixes', []);
        $upperEvent = strtoupper($eventName);
        foreach ($reservedPrefixes as $prefix) {
            if (str_starts_with($upperEvent, strtoupper((string) $prefix))) {
                return response()->json([
                    'success' => false,
                    'error_code' => 'RESERVED_CORE_EVENT',
                    'message' => "Event [{$eventName}] belongs to a reserved core namespace.",
                ], Response::HTTP_FORBIDDEN);
            }
        }

        // Enforce per-module allowed_events whitelist (null = unrestricted non-reserved, [] = deny all).
        if ($currentModule && $currentModule->allowed_events !== null) {
            $allowed = false;
            foreach ($currentModule->allowed_events as $pattern) {
                $pattern = (string) $pattern;
                if ($pattern === '*' || $pattern === $eventName) {
                    $allowed = true;
                    break;
                }
                if (str_ends_with($pattern, '*') && str_starts_with($eventName, substr($pattern, 0, -1))) {
                    $allowed = true;
                    break;
                }
            }

            if (!$allowed) {
                return response()->json([
                    'success' => false,
                    'error_code' => 'EVENT_NOT_ALLOWED',
                    'message' => "Module [{$sourceModuleId}] is not permitted to publish [{$eventName}].",
                ], Response::HTTP_FORBIDDEN);
            }
        }

        // Enforce per-module allowed_scopes whitelist (defaults to ['public']).
        $allowedScopes = ($currentModule && $currentModule->allowed_scopes !== null)
            ? $currentModule->allowed_scopes
            : config('modular.event_bus.default_allowed_scopes', ['public']);

        if (!in_array($scope, $allowedScopes, true)) {
            return response()->json([
                'success' => false,
                'error_code' => 'SCOPE_NOT_ALLOWED',
                'message' => "Module [{$sourceModuleId}] is not permitted to publish with scope [{$scope}].",
            ], Response::HTTP_FORBIDDEN);
        }

        $event = $this->eventBus->publish(
            $eventName,
            $validated['payload'],
            $sourceModuleId,
            $scope,
            isset($validated['target_user_id']) ? (int) $validated['target_user_id'] : null
        );

        return response()->json([
            'success' => true,
            'message' => "Sự kiện [{$eventName}] đã được phát tán qua Redis Event Bus.",
            'event' => $event,
        ], Response::HTTP_CREATED);
    }

    /**
     * POST /api/events/ticket
     * Issues a single-use short-lived Redis ticket for GET /api/core/events/stream?ticket=...
     */
    public function issueSseTicket(Request $request)
    {
        $user = $request->user();
        $token = (string) $request->attributes->get('cams_token', '');

        try {
            $decoded = $this->jwt->decode($token);
        } catch (\Throwable) {
            return response()->json([
                'success' => false,
                'error_code' => 'INVALID_OR_REVOKED_TOKEN',
                'message' => 'Authentication token is invalid or revoked.',
            ], Response::HTTP_UNAUTHORIZED);
        }

        $ticket = bin2hex(random_bytes(24));
        $ttl = max(5, (int) config('modular.event_bus.sse_ticket_ttl_seconds', 30));
        $claims = [
            'sub' => (string) $user->id,
            'user_id' => $user->id,
            'jti' => $decoded->jti ?? null,
            'iat' => (int) ($decoded->iat ?? now()->timestamp),
            'iat_ms' => (int) ($decoded->iat_ms ?? ((int) ($decoded->iat ?? now()->timestamp) * 1000)),
            'global_role' => $user->global_role,
            'role' => $user->global_role,
        ];

        try {
            Redis::setex(self::SSE_TICKET_PREFIX . $ticket, $ttl, json_encode($claims));
        } catch (\Throwable $e) {
            Log::error('Failed to issue SSE ticket: ' . $e->getMessage());
            return response()->json([
                'success' => false,
                'error_code' => 'TICKET_STORE_UNAVAILABLE',
                'message' => 'Realtime ticket service is temporarily unavailable.',
            ], Response::HTTP_SERVICE_UNAVAILABLE);
        }

        return response()->json([
            'success' => true,
            'ticket' => $ticket,
            'expires_in' => $ttl,
        ], Response::HTTP_CREATED);
    }
}
