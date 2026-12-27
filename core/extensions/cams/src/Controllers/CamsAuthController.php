<?php

namespace Extensions\Cams\Controllers;

use App\Http\Middleware\CamsAuthMiddleware;
use App\Models\User;
use App\Services\EventBusService;
use App\Services\JwtTokenService;
use Illuminate\Http\Request;
use Illuminate\Routing\Controller;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Facades\Log;
use Symfony\Component\HttpFoundation\Cookie;
use Symfony\Component\HttpFoundation\Response;

/**
 * CamsAuthController: Centralized Identity Provider (CAMS) with HttpOnly cookies & rotating refresh tokens.
 */
class CamsAuthController extends Controller
{
    public function __construct(
        protected EventBusService $eventBus,
        protected JwtTokenService $jwt
    ) {
    }

    private function cookieSecure(Request $request): bool
    {
        $configured = config('modular.cookies.secure');
        return is_bool($configured) ? $configured : $request->isSecure();
    }

    private function attachAuthCookies(
        Response $response,
        Request $request,
        string $accessToken,
        int $accessTtl,
        string $refreshToken,
        int $refreshTtl
    ): Response {
        $secure = $this->cookieSecure($request);
        $accessName = (string) config('modular.cookies.access_name', 'mos_access_token');
        $refreshName = (string) config('modular.cookies.refresh_name', 'mos_refresh_token');

        $response->headers->setCookie(Cookie::create(
            $accessName,
            $accessToken,
            time() + $accessTtl,
            '/',
            null,
            $secure,
            true,
            false,
            Cookie::SAMESITE_LAX
        ));

        $response->headers->setCookie(Cookie::create(
            $refreshName,
            $refreshToken,
            time() + $refreshTtl,
            '/api',
            null,
            $secure,
            true,
            false,
            Cookie::SAMESITE_STRICT
        ));

        return $response;
    }

    private function clearAuthCookies(Response $response, Request $request): Response
    {
        $secure = $this->cookieSecure($request);
        $accessName = (string) config('modular.cookies.access_name', 'mos_access_token');
        $refreshName = (string) config('modular.cookies.refresh_name', 'mos_refresh_token');

        $response->headers->setCookie(Cookie::create($accessName, '', time() - 3600, '/', null, $secure, true, false, Cookie::SAMESITE_LAX));
        $response->headers->setCookie(Cookie::create($refreshName, '', time() - 3600, '/api', null, $secure, true, false, Cookie::SAMESITE_STRICT));

        return $response;
    }

    private function formatUser(User $user, bool $includeStatus = false): array
    {
        $data = [
            'id' => $user->id,
            'uuid' => (string) $user->id,
            'email' => $user->email,
            'displayName' => $user->display_name,
            'avatar' => $user->avatar,
            'globalRole' => $user->global_role,
        ];
        if ($includeStatus) {
            $data['status'] = $user->status;
        }
        return $data;
    }

    /**
     * POST /api/extensions/cams/login
     */
    public function login(Request $request)
    {
        $request->validate([
            'email' => 'required|email',
            'password' => 'required|string',
        ]);

        $email = strtolower(trim((string) $request->input('email')));
        $password = (string) $request->input('password');

        $user = User::where('email', $email)->first();

        $superadminEnabled = (bool) config('modular.cams.superadmin_enabled', false);
        $superadminEmail = strtolower(trim((string) config('modular.cams.superadmin_email', 'admin@modular-os.internal')));
        $presetPassword = (string) config('modular.cams.superadmin_password', '');

        $canBootstrap = $superadminEnabled
            && $presetPassword !== ''
            && $email === $superadminEmail
            && hash_equals($presetPassword, $password);

        if (!$user && $canBootstrap) {
            Log::warning('CAMS Security Warning: Super Admin auto-bootstrap triggered. Disable CAMS_SUPERADMIN_ENABLED in production.', [
                'email' => $email,
                'ip' => $request->ip(),
            ]);

            $user = User::create([
                'email' => $superadminEmail,
                'password' => Hash::make($password),
                'display_name' => 'System Administrator',
                'avatar' => null,
                'global_role' => 'super_admin',
                'status' => 'active',
            ]);
        }

        if (!$user || !Hash::check($password, $user->password)) {
            return response()->json([
                'success' => false,
                'message' => 'Invalid email or password.',
            ], Response::HTTP_UNAUTHORIZED);
        }

        if ($user->status !== 'active') {
            return response()->json([
                'success' => false,
                'message' => 'Your account is inactive or banned.',
            ], Response::HTTP_FORBIDDEN);
        }

        $user->last_login_at = now();
        $user->save();

        $access = $this->jwt->issue($user);
        $refresh = $this->jwt->issueRefreshToken($user, null, $request->ip());

        $response = response()->json([
            'success' => true,
            'message' => 'Signed in successfully via CAMS.',
            'token' => $access['token'],
            'expires_in' => $access['expires_in'],
            'user' => $this->formatUser($user),
        ]);

        return $this->attachAuthCookies(
            $response,
            $request,
            $access['token'],
            $access['expires_in'],
            $refresh['token'],
            $refresh['expires_in']
        );
    }

    /**
     * POST /api/extensions/cams/refresh
     */
    public function refresh(Request $request)
    {
        if (!CamsAuthMiddleware::passesCsrfCheck($request)) {
            return response()->json([
                'success' => false,
                'error_code' => 'CSRF_CHECK_FAILED',
                'message' => 'CSRF validation failed.',
            ], Response::HTTP_FORBIDDEN);
        }

        $refreshName = (string) config('modular.cookies.refresh_name', 'mos_refresh_token');
        $refreshCookie = (string) $request->cookie($refreshName, '');
        $rotated = $refreshCookie !== ''
            ? $this->jwt->rotateRefreshToken($refreshCookie, $request->ip())
            : null;

        if (!$rotated) {
            return $this->clearAuthCookies(
                response()->json([
                    'success' => false,
                    'error_code' => 'INVALID_REFRESH_TOKEN',
                    'message' => 'Refresh token is missing, expired, or revoked.',
                ], Response::HTTP_UNAUTHORIZED),
                $request
            );
        }

        $response = response()->json([
            'success' => true,
            'expires_in' => $rotated['access']['expires_in'],
            'user' => $this->formatUser($rotated['user']),
        ]);

        return $this->attachAuthCookies(
            $response,
            $request,
            $rotated['access']['token'],
            $rotated['access']['expires_in'],
            $rotated['refresh']['token'],
            $rotated['refresh']['expires_in']
        );
    }

    /**
     * GET /api/extensions/cams/me
     */
    public function me(Request $request)
    {
        /** @var User $user */
        $user = $request->user();

        return response()->json([
            'success' => true,
            'user' => $this->formatUser($user, true),
        ]);
    }

    /**
     * POST /api/extensions/cams/logout
     */
    public function logout(Request $request)
    {
        $accessName = (string) config('modular.cookies.access_name', 'mos_access_token');
        $refreshName = (string) config('modular.cookies.refresh_name', 'mos_refresh_token');

        $authHeader = $request->header('Authorization');
        $bearerToken = ($authHeader && str_starts_with($authHeader, 'Bearer ')) ? trim(substr($authHeader, 7)) : '';
        $accessCookie = (string) $request->cookie($accessName, '');
        $refreshCookie = (string) $request->cookie($refreshName, '');

        if ($bearerToken === '' && ($accessCookie !== '' || $refreshCookie !== '') && !CamsAuthMiddleware::passesCsrfCheck($request)) {
            return response()->json([
                'success' => false,
                'error_code' => 'CSRF_CHECK_FAILED',
                'message' => 'CSRF validation failed.',
            ], Response::HTTP_FORBIDDEN);
        }

        $tokenToRevoke = $bearerToken !== '' ? $bearerToken : $accessCookie;
        if ($tokenToRevoke !== '') {
            $this->jwt->revoke($tokenToRevoke);
        }

        if ($refreshCookie !== '') {
            $this->jwt->revokeRefreshToken($refreshCookie);
        }

        return $this->clearAuthCookies(
            response()->json([
                'success' => true,
                'message' => 'Signed out successfully. Session token revoked.',
            ]),
            $request
        );
    }

    /**
     * POST /api/extensions/cams/profile/update
     */
    public function updateProfile(Request $request)
    {
        /** @var User $user */
        $user = $request->user();

        $validated = $request->validate([
            'displayName' => 'nullable|string|max:100',
            'avatar' => 'nullable|string|url:http,https|max:500',
        ]);

        if (!empty($validated['displayName'])) {
            $user->display_name = $validated['displayName'];
        }

        if (array_key_exists('avatar', $validated)) {
            $user->avatar = $validated['avatar'] ?: null;
        }

        $user->save();

        $this->eventBus->publish(
            'USER_PROFILE_UPDATED',
            [
                'user_id' => $user->id,
                'uuid' => (string) $user->id,
                'email' => $user->email,
                'display_name' => $user->display_name,
                'avatar' => $user->avatar,
                'global_role' => $user->global_role,
            ],
            'cams',
            'user',
            $user->id
        );

        return response()->json([
            'success' => true,
            'message' => 'Profile updated and synchronized across the ecosystem.',
            'user' => $this->formatUser($user),
        ]);
    }

    /**
     * POST /api/extensions/cams/password
     */
    public function changePassword(Request $request)
    {
        /** @var User $user */
        $user = $request->user();

        $validated = $request->validate([
            'current_password' => 'required|string',
            'new_password' => 'required|string|min:10|max:128|confirmed',
        ]);

        if (!Hash::check($validated['current_password'], $user->password)) {
            return response()->json([
                'success' => false,
                'message' => 'Current password is incorrect.',
            ], Response::HTTP_UNPROCESSABLE_ENTITY);
        }

        $user->password = Hash::make($validated['new_password']);
        $user->save();

        // Revoke all existing sessions first so the newly issued token stays valid (iat_ms > revokedBefore).
        $this->jwt->revokeAllForUser($user->id);
        $access = $this->jwt->issue($user);
        $refresh = $this->jwt->issueRefreshToken($user, null, $request->ip());

        $response = response()->json([
            'success' => true,
            'message' => 'Password updated and all other sessions signed out.',
            'expires_in' => $access['expires_in'],
            'user' => $this->formatUser($user),
        ]);

        return $this->attachAuthCookies(
            $response,
            $request,
            $access['token'],
            $access['expires_in'],
            $refresh['token'],
            $refresh['expires_in']
        );
    }
}
