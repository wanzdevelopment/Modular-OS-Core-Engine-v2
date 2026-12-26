<?php

namespace App\Http\Middleware;

use App\Models\ExtensionRegistry;
use Closure;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Cache;
use Symfony\Component\HttpFoundation\Response;

/**
 * CheckExtensionActiveMiddleware: Enforces live extension toggle without restarting Octane.
 */
class CheckExtensionActiveMiddleware
{
    public const CACHE_PREFIX = 'ext:active:';

    public function handle(Request $request, Closure $next, string $identifier): Response
    {
        $isActive = Cache::remember(
            self::CACHE_PREFIX . $identifier,
            60,
            static fn(): bool => ExtensionRegistry::where('identifier', $identifier)
                ->where('is_active', true)
                ->exists()
        );

        if (!$isActive) {
            return response()->json([
                'success' => false,
                'error_code' => 'EXTENSION_DISABLED',
                'message' => "Extension [{$identifier}] is currently disabled.",
            ], Response::HTTP_NOT_FOUND);
        }

        return $next($request);
    }
}
