<?php

namespace App\Services;

use App\Models\ModuleRegistry;
use Illuminate\Http\Client\Pool;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Facades\Redis;
use Illuminate\Support\Str;

/**
 * EventBusService: Redis Streams + Pub/Sub backbone with signed outbound module webhooks.
 */
class EventBusService
{
    public const MAIN_CHANNEL = 'modular_os_events';
    public const EVENT_LOG_KEY = 'modular_os_event_history';
    public const STREAM_KEY = 'modular_os_events_stream';
    private const STREAM_MAX_LEN = 1000;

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

        $rawForStream = json_encode($eventData);

        try {
            $streamId = null;
            try {
                $res = Redis::connection()->command('xAdd', [
                    self::STREAM_KEY,
                    '*',
                    ['data' => $rawForStream],
                    self::STREAM_MAX_LEN,
                    true,
                ]);
                if (is_string($res) && $res !== '') {
                    $streamId = $res;
                }
            } catch (\Throwable $streamErr) {
                Log::warning('Redis XADD failed: ' . $streamErr->getMessage());
            }

            if ($streamId !== null) {
                $eventData['stream_id'] = $streamId;
            }

            $jsonEncoded = json_encode($eventData);
            Redis::publish(self::MAIN_CHANNEL, $jsonEncoded);
            Redis::publish("modular_os_events:{$eventName}", $jsonEncoded);
            Redis::lpush(self::EVENT_LOG_KEY, $jsonEncoded);
            Redis::ltrim(self::EVENT_LOG_KEY, 0, 99);

            Log::info("Event Bus [{$eventName}] from [{$sourceModuleId}] (scope: {$scope})");
        } catch (\Throwable $e) {
            Log::error('Redis publish failed: ' . $e->getMessage());
            throw $e;
        }

        $this->dispatchWebhooks($eventData, $sourceModuleId);

        return $eventData;
    }

    protected function dispatchWebhooks(array $eventData, string $sourceModuleId): void
    {
        // Never leak private user/admin events to external module webhooks.
        if (($eventData['scope'] ?? 'public') !== 'public') {
            return;
        }

        try {
            $subscribers = ModuleRegistry::active()
                ->whereNotNull('webhook_url')
                ->where('module_id', '!=', $sourceModuleId)
                ->get();
        } catch (\Throwable) {
            return;
        }

        $eventName = (string) ($eventData['event'] ?? '');
        $body = json_encode($eventData);
        $targets = [];

        foreach ($subscribers as $module) {
            if (!$module->subscribesToEvent($eventName)) {
                continue;
            }

            $url = (string) $module->webhook_url;
            if (ModuleRegistry::isBackendUrlSafe($url) !== null) {
                Log::warning("Skipping unsafe webhook URL for [{$module->module_id}].");
                continue;
            }

            $secret = $module->getDecryptedSecret();
            if (!$secret) {
                Log::warning("Skipping webhook for [{$module->module_id}]: secret not configured.");
                continue;
            }

            $path = '/' . ltrim((string) (parse_url($url, PHP_URL_PATH) ?: '/'), '/');
            $timestamp = (string) ((int) floor(microtime(true) * 1000));
            $nonce = (string) Str::uuid();
            $canonical = "POST\n{$path}\n{$timestamp}\n{$nonce}\n{$body}";
            $signature = hash_hmac('sha256', $canonical, $secret);

            $targets[] = [
                'module_id' => $module->module_id,
                'url' => $url,
                'headers' => [
                    'Content-Type' => 'application/json',
                    'X-Module-ID' => 'core-kernel',
                    'X-Timestamp' => $timestamp,
                    'X-Nonce' => $nonce,
                    'X-HMAC-Signature' => $signature,
                    'X-Event-ID' => (string) ($eventData['id'] ?? ''),
                    'X-Event-Name' => $eventName,
                ],
            ];
        }

        if (empty($targets)) {
            return;
        }

        // shortcut: concurrent in-process Http::pool(); move to a dedicated Redis queue worker if webhook fan-out grows past ~10 subscribers per event.
        $responses = Http::pool(static function (Pool $pool) use ($targets, $body) {
            $calls = [];
            foreach ($targets as $target) {
                $calls[$target['module_id']] = $pool->as($target['module_id'])
                    ->withoutRedirecting()
                    ->timeout(2)
                    ->connectTimeout(1)
                    ->withHeaders($target['headers'])
                    ->withBody($body, 'application/json')
                    ->post($target['url']);
            }
            return $calls;
        });

        foreach ($responses as $moduleId => $resp) {
            if ($resp instanceof \Throwable) {
                Log::warning("Webhook delivery failed for [{$moduleId}] ({$eventName}): " . $resp->getMessage());
            }
        }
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
