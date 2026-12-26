<?php

namespace Extensions\Cams\Controllers;

use App\Models\User;
use App\Services\EventBusService;
use App\Services\JwtTokenService;
use Illuminate\Http\Request;
use Illuminate\Routing\Controller;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Facades\Log;
use Symfony\Component\HttpFoundation\Response;

/**
 * CamsAuthController: Centralized Identity Provider (CAMS) for Modular-OS v2.
 */
class CamsAuthController extends Controller
{
    public function __construct(
        protected EventBusService $eventBus,
        protected JwtTokenService $jwt
    ) {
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

        // Super admin bootstrap is ONLY allowed when explicitly enabled AND a non-empty password is configured.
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
                'display_name' => 'Hạt Nhân Quản Trị',
                'avatar' => 'https://api.dicebear.com/7.x/bottts/svg?seed=ModularAdmin',
                'global_role' => 'super_admin',
                'status' => 'active',
            ]);
        }

        $isValid = $user && Hash::check($password, $user->password);

        if (!$isValid) {
            return response()->json([
                'success' => false,
                'message' => 'Email hoặc mật khẩu không chính xác.',
            ], Response::HTTP_UNAUTHORIZED);
        }

        if ($user->status !== 'active') {
            return response()->json([
                'success' => false,
                'message' => 'Tài khoản của bạn đã bị khóa hoặc chưa kích hoạt.',
            ], Response::HTTP_FORBIDDEN);
        }

        $user->last_login_at = now();
        $user->save();

        $issued = $this->jwt->issue($user);

        return response()->json([
            'success' => true,
            'message' => 'Đăng nhập thành công qua CAMS.',
            'token' => $issued['token'],
            'expires_in' => $issued['expires_in'],
            'user' => [
                'id' => $user->id,
                'uuid' => (string) $user->id,
                'email' => $user->email,
                'displayName' => $user->display_name,
                'avatar' => $user->avatar,
                'globalRole' => $user->global_role,
            ],
        ]);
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
            'user' => [
                'id' => $user->id,
                'uuid' => (string) $user->id,
                'email' => $user->email,
                'displayName' => $user->display_name,
                'avatar' => $user->avatar,
                'globalRole' => $user->global_role,
                'status' => $user->status,
            ],
        ]);
    }

    /**
     * POST /api/extensions/cams/logout
     */
    public function logout(Request $request)
    {
        $token = (string) $request->attributes->get('cams_token', '');
        if ($token !== '') {
            $this->jwt->revoke($token);
        }

        return response()->json([
            'success' => true,
            'message' => 'Đăng xuất thành công. Token đã được thu hồi.',
        ]);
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

        if (!empty($validated['avatar'])) {
            $user->avatar = $validated['avatar'];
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
            'cams'
        );

        return response()->json([
            'success' => true,
            'message' => 'Hồ sơ đã cập nhật và đồng bộ toàn hệ sinh thái.',
            'user' => [
                'id' => $user->id,
                'uuid' => (string) $user->id,
                'email' => $user->email,
                'displayName' => $user->display_name,
                'avatar' => $user->avatar,
                'globalRole' => $user->global_role,
            ],
        ]);
    }
}
