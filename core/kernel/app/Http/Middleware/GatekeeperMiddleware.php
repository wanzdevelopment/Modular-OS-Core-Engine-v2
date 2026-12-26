<?php

namespace App\Http\Middleware;

use App\Models\ModuleRegistry;
use App\Services\JwtTokenService;
use Closure;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Cache;
use Symfony\Component\HttpFoundation\Response;

/**
 * GatekeeperMiddleware: Zero-Trust & Anti-Mesh verification for M2M requests.
 *
 * Enforces:
 * 1. Active module identity (X-Module-ID).
 * 2. Mandatory fresh timestamp (X-Timestamp) within configured skew window.
 * 3. Mandatory unique nonce (X-Nonce) persisted in cache after signature verification.
 * 4. Constant-time HMAC-SHA256 signature verification using decrypted module secret.
 * 5. Optional CAMS user JWT verification when module.requires_auth is true.
 */
class GatekeeperMiddleware
{
    public const NONCE_PREFIX = 'gatekeeper:nonce:';

    public function __construct(protected JwtTokenService $jwt)
    {
    }

    public function handle(Request $request, Closure $next): Response
    {
        // 1. MODULE IDENTITY
        $moduleId = $request->header('X-Module-ID');
        if (!$moduleId) {
            return response()->json([
                'success' => false,
                'error_code' => 'MISSING_MODULE_ID',
                'message' => 'Lỗi bảo mật Zero-Trust: Thiếu Header định danh [X-Module-ID].',
            ], Response::HTTP_FORBIDDEN);
        }

        $module = ModuleRegistry::where('module_id', $moduleId)
            ->where('is_active', true)
            ->first();

        if (!$module) {
            return response()->json([
                'success' => false,
                'error_code' => 'UNAUTHORIZED_OR_INACTIVE_MODULE',
                'message' => "Module [{$moduleId}] không tồn tại trên hệ thống hoặc đã bị tắt kích hoạt.",
            ], Response::HTTP_FORBIDDEN);
        }

        $request->attributes->set('current_module', $module);

        // 2. MANDATORY TIMESTAMP (ANTI-REPLAY WINDOW)
        $timestamp = $request->header('X-Timestamp');
        if ($timestamp === null || $timestamp === '' || !ctype_digit((string) $timestamp)) {
            return response()->json([
                'success' => false,
                'error_code' => 'MISSING_TIMESTAMP',
                'message' => 'Lỗi bảo mật Anti-Replay: Thiếu hoặc sai định dạng Header [X-Timestamp].',
            ], Response::HTTP_FORBIDDEN);
        }

        $requestTime = (int) $timestamp;
        if ($requestTime > 1000000000000) {
            $requestTime = (int) ($requestTime / 1000);
        }

        $maxSkew = (int) config('modular.gatekeeper.timestamp_skew_seconds', 300);
        if (abs(time() - $requestTime) > $maxSkew) {
            return response()->json([
                'success' => false,
                'error_code' => 'REPLAY_ATTACK_DETECTED',
                'message' => "Yêu cầu bị từ chối: Lệch thời gian quá {$maxSkew} giây (Nghi vấn Replay Attack).",
            ], Response::HTTP_FORBIDDEN);
        }

        // 3. MANDATORY NONCE
        $nonce = (string) $request->header('X-Nonce', '');
        if (!preg_match('/^[A-Za-z0-9_\-]{8,128}$/', $nonce)) {
            return response()->json([
                'success' => false,
                'error_code' => 'MISSING_OR_INVALID_NONCE',
                'message' => 'Lỗi bảo mật Anti-Replay: Thiếu hoặc sai định dạng Header [X-Nonce].',
            ], Response::HTTP_FORBIDDEN);
        }

        // 4. MANDATORY HMAC-SHA256 SIGNATURE
        $hmacSignature = $request->header('X-HMAC-Signature');
        if (!$hmacSignature) {
            return response()->json([
                'success' => false,
                'error_code' => 'MISSING_HMAC_SIGNATURE',
                'message' => 'Lỗi bảo mật Anti-Mesh: Thiếu chữ ký số [X-HMAC-Signature].',
            ], Response::HTTP_FORBIDDEN);
        }

        $secretKey = $module->getDecryptedSecret();
        if (!$secretKey) {
            return response()->json([
                'success' => false,
                'error_code' => 'MODULE_SECRET_NOT_CONFIGURED',
                'message' => "Lỗi bảo mật Zero-Trust: Module [{$moduleId}] chưa thiết lập khóa bí mật (Secret Key).",
            ], Response::HTTP_FORBIDDEN);
        }

        $rawPayload = $request->getContent();
        $canonicalPath = '/' . ltrim($request->path(), '/');
        $canonicalString = strtoupper($request->method()) . "\n{$canonicalPath}\n{$timestamp}\n{$nonce}\n{$rawPayload}";
        $compactString = "{$rawPayload}:{$timestamp}:{$nonce}";

        $expectedCanonical = hash_hmac('sha256', $canonicalString, $secretKey);
        $expectedCompact = hash_hmac('sha256', $compactString, $secretKey);

        if (!hash_equals($expectedCanonical, $hmacSignature) && !hash_equals($expectedCompact, $hmacSignature)) {
            return response()->json([
                'success' => false,
                'error_code' => 'INVALID_HMAC_SIGNATURE',
                'message' => 'Chữ ký HMAC không khớp! Dữ liệu đã bị can thiệp hoặc khóa bí mật không đúng.',
            ], Response::HTTP_FORBIDDEN);
        }

        // 5. ATOMIC NONCE REPLAY CHECK (executed AFTER signature check to prevent cache pollution)
        $nonceTtl = (int) config('modular.gatekeeper.nonce_ttl_seconds', 360);
        $nonceKey = self::NONCE_PREFIX . "{$moduleId}:{$nonce}";
        if (!Cache::add($nonceKey, 1, $nonceTtl)) {
            return response()->json([
                'success' => false,
                'error_code' => 'REPLAY_NONCE_DETECTED',
                'message' => 'Yêu cầu bị từ chối: Nonce đã được sử dụng trước đó (Replay Attack).',
            ], Response::HTTP_FORBIDDEN);
        }

        // 6. OPTIONAL CAMS USER JWT VERIFICATION
        if ($module->requires_auth) {
            $authHeader = $request->header('Authorization');
            if (!$authHeader || !str_starts_with($authHeader, 'Bearer ')) {
                return response()->json([
                    'success' => false,
                    'error_code' => 'AUTH_TOKEN_REQUIRED',
                    'message' => "Module [{$moduleId}] yêu cầu xác thực người dùng. Thiếu Authorization Bearer token.",
                ], Response::HTTP_UNAUTHORIZED);
            }

            $jwtToken = trim(substr($authHeader, 7));
            $user = $this->jwt->resolveActiveUser($jwtToken);

            if (!$user) {
                return response()->json([
                    'success' => false,
                    'error_code' => 'INVALID_EXPIRED_TOKEN',
                    'message' => 'JWT Token không hợp lệ, đã hết hạn, đã thu hồi hoặc tài khoản bị khóa.',
                ], Response::HTTP_UNAUTHORIZED);
            }

            $request->attributes->set('authenticated_user', $user);
            $request->setUserResolver(static fn() => $user);
        }

        return $next($request);
    }
}
