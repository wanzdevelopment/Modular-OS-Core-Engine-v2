<?php

namespace App\Http\Middleware;

use App\Services\JwtTokenService;
use Closure;
use Illuminate\Http\Request;
use Symfony\Component\HttpFoundation\Response;

/**
 * CamsAuthMiddleware: Verifies CAMS Bearer JWT and attaches the active User to the request.
 */
class CamsAuthMiddleware
{
    public function __construct(protected JwtTokenService $jwt)
    {
    }

    public function handle(Request $request, Closure $next): Response
    {
        $authHeader = $request->header('Authorization');
        if (!$authHeader || !str_starts_with($authHeader, 'Bearer ')) {
            return response()->json([
                'success' => false,
                'error_code' => 'AUTH_TOKEN_REQUIRED',
                'message' => 'Authentication required. Missing Bearer token.',
            ], Response::HTTP_UNAUTHORIZED);
        }

        $token = trim(substr($authHeader, 7));
        if ($token === '') {
            return response()->json([
                'success' => false,
                'error_code' => 'AUTH_TOKEN_REQUIRED',
                'message' => 'Authentication required. Empty Bearer token.',
            ], Response::HTTP_UNAUTHORIZED);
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
