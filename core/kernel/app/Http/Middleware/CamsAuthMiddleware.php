<?php

namespace App\Http\Middleware;

use App\Services\JwtTokenService;
use Closure;
use Illuminate\Http\Request;
use Symfony\Component\HttpFoundation\Response;

/**
 * CamsAuthMiddleware: Verifies CAMS Bearer JWT or HttpOnly cookie with CSRF defense-in-depth.
 */
class CamsAuthMiddleware
{
    public function __construct(protected JwtTokenService $jwt)
    {
    }

    public static function passesCsrfCheck(Request $request): bool
    {
        if (in_array(strtoupper($request->method()), ['GET', 'HEAD', 'OPTIONS'], true)) {
            return true;
        }

        if ($request->header('X-Requested-With') === 'XMLHttpRequest') {
            return true;
        }

        $origin = rtrim((string) $request->header('Origin', ''), '/');
        if ($origin !== '') {
            $allowed = array_map(
                static fn($o) => rtrim((string) $o, '/'),
                array_merge(
                    config('cors.allowed_origins', []),
                    [(string) config('app.url', '')]
                )
            );
            return in_array($origin, $allowed, true);
        }

        return false;
    }

    public function handle(Request $request, Closure $next): Response
    {
        $token = '';
        $viaCookie = false;

        $authHeader = $request->header('Authorization');
        if ($authHeader && str_starts_with($authHeader, 'Bearer ')) {
            $token = trim(substr($authHeader, 7));
        } else {
            $cookieName = (string) config('modular.cookies.access_name', 'mos_access_token');
            $cookieVal = $request->cookie($cookieName);
            if (is_string($cookieVal) && $cookieVal !== '') {
                $token = $cookieVal;
                $viaCookie = true;
            }
        }

        if ($token === '') {
            return response()->json([
                'success' => false,
                'error_code' => 'AUTH_TOKEN_REQUIRED',
                'message' => 'Authentication required. Missing token.',
            ], Response::HTTP_UNAUTHORIZED);
        }

        if ($viaCookie && !self::passesCsrfCheck($request)) {
            return response()->json([
                'success' => false,
                'error_code' => 'CSRF_CHECK_FAILED',
                'message' => 'CSRF validation failed for cookie-authenticated mutation.',
            ], Response::HTTP_FORBIDDEN);
        }

        $user = $this->jwt->resolveActiveUser($token);
        if (!$user) {
            return response()->json([
                'success' => false,
                'error_code' => 'INVALID_OR_REVOKED_TOKEN',
                'message' => 'Authentication token is invalid, expired, revoked, or user is inactive.',
            ], Response::HTTP_UNAUTHORIZED);
        }

        $request->attributes->set('authenticated_user', $user);
        $request->attributes->set('cams_token', $token);
        $request->setUserResolver(static fn() => $user);

        return $next($request);
    }
}
