<?php

namespace App\Http\Middleware;

use Closure;
use Illuminate\Http\Request;
use Symfony\Component\HttpFoundation\Response;

/**
 * RequireRoleMiddleware: Enforces global_role RBAC checks on authenticated requests.
 */
class RequireRoleMiddleware
{
    public function handle(Request $request, Closure $next, string ...$roles): Response
    {
        $user = $request->user() ?? $request->attributes->get('authenticated_user');

        if (!$user) {
            return response()->json([
                'success' => false,
                'error_code' => 'AUTH_TOKEN_REQUIRED',
                'message' => 'Authentication required.',
            ], Response::HTTP_UNAUTHORIZED);
        }

        if (!in_array($user->global_role, $roles, true)) {
            return response()->json([
                'success' => false,
                'error_code' => 'INSUFFICIENT_ROLE',
                'message' => 'You do not have permission to perform this action.',
            ], Response::HTTP_FORBIDDEN);
        }

        return $next($request);
    }
}
