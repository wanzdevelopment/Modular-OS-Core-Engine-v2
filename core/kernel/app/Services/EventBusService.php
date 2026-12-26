<?php

namespace App\Services;

use Illuminate\Support\Facades\Log;
use Illuminate\Support\Facades\Redis;
use Illuminate\Support\Str;

/**
 * EventBusService: Redis Pub/Sub backbone for Anti-Mesh cross-module messaging.
 */
class EventBusService
{
    public const MAIN_CHANNEL = 'modular_os_events';
    public const EVENT_LOG_KEY = 'modular_os_event_history';

    public function publish(
        string $eventName,
        array $payload,
        string $sourceModuleId,
        string $scope = 'public',
        ?int $targetUserId = null
    ): array {
        $eventData = [
            'id' => (string) Str::uuid(),
            'event' => $eventName,
            'source_module' => $sourceModuleId,
            'scope' => $scope,
            'target_user_id' => $targetUserId,
            'payload' => $payload,
            'timestamp' => now()->toIso8601String(),
            'epoch_ms' => round(microtime(true) * 1000),
        ];

        $jsonEncoded = json_encode($eventData);

        try {
            Redis::publish(self::MAIN_CHANNEL, $jsonEncoded);
            Redis::publish("modular_os_events:{$eventName}", $jsonEncoded);
            Redis::lpush(self::EVENT_LOG_KEY, $jsonEncoded);
            Redis::ltrim(self::EVENT_LOG_KEY, 0, 99);

            Log::info("Event Bus [{$eventName}] from [{$sourceModuleId}] (scope: {$scope})");
        } catch (\Throwable $e) {
            Log::error('Redis publish failed: ' . $e->getMessage());
            throw $e;
        }

        return $eventData;
    }

    public function getRecentEvents(int $limit = 50): array
    {
        try {
            $rawEvents = Redis::lrange(self::EVENT_LOG_KEY, 0, $limit - 1);
            return array_values(array_filter(
                array_map(static fn($item) => json_decode($item, true), $rawEvents ?: [])
            ));
        } catch (\Throwable $e) {
            Log::warning('Redis event log read failed: ' . $e->getMessage());
            return [];
        }
    }
}
