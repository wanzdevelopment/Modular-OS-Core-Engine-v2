<?php

namespace App\Services;

use App\Models\RefreshToken;
use App\Models\User;
use Firebase\JWT\ExpiredException;
use Firebase\JWT\JWT;
use Firebase\JWT\Key;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Facades\Redis;
use Illuminate\Support\Str;
use RuntimeException;
use UnexpectedValueException;

/**
 * JwtTokenService: Centralized JWT issuance, rotating refresh tokens, and jti/user-level revocation.
 */
class JwtTokenService
{
    public const REVOKED_PREFIX = 'cams:revoked:';
    public const USER_REVOKED_PREFIX = 'cams:revoked_before:';
    public const REVOCATION_CHANNEL = 'modular_os_auth_revocations';

    public function getSecret(): string
    {
        $secret = (string) config('modular.jwt.secret', '');
        if (strlen($secret) < 32) {
            throw new RuntimeException('JWT_SECRET is not configured or too short (minimum 32 characters required).');
        }

        return $secret;
    }

    private function getUserRevokedBefore(int|string $userId): ?int
    {
        $key = self::USER_REVOKED_PREFIX . $userId;
        $cached = Cache::get($key);
        if ($cached !== null) {
            return (int) $cached;
        }

        try {
            $redisVal = Redis::get($key);
            if ($redisVal !== null && $redisVal !== false) {
                return (int) $redisVal;
            }
        } catch (\Throwable) {
            // Keep verification functional in test environments without Redis.
        }

        return null;
    }

    /**
     * Issue a signed HS256 access JWT containing a unique jti for revocation support.
     *
     * @return array{token: string, expires_in: int, jti: string}
     */
    public function issue(User $user): array
    {
        $ttl = (int) config('modular.jwt.ttl_seconds', 900);
        $issuer = (string) config('modular.jwt.issuer', 'modular-os-kernel');
        $algo = (string) config('modular.jwt.algo', 'HS256');
        $nowMs = (int) floor(microtime(true) * 1000);
        $now = intdiv($nowMs, 1000);

        // Keep iat strictly <= real clock; advance only millisecond iat_ms if revoked in the same ms.
        $revokedBefore = $this->getUserRevokedBefore($user->id);
        if ($revokedBefore !== null) {
            $cutoffMs = $revokedBefore < 1_000_000_000_000 ? ($revokedBefore * 1000) : $revokedBefore;
            if ($nowMs <= $cutoffMs) {
                $nowMs = $cutoffMs + 1;
            }
        }

        $jti = (string) Str::uuid();

        $payload = [
            'iss' => $issuer,
            'sub' => (string) $user->id,
            'user_id' => $user->id,
            'uuid' => (string) $user->id,
            'jti' => $jti,
            'email' => $user->email,
            'display_name' => $user->display_name,
            'avatar' => $user->avatar,
            'role' => $user->global_role,
            'global_role' => $user->global_role,
            'iat' => $now,
            'iat_ms' => $nowMs,
            'exp' => $now + $ttl,
        ];

        return [
            'token' => JWT::encode($payload, $this->getSecret(), $algo),
            'expires_in' => $ttl,
            'jti' => $jti,
        ];
    }

    /**
     * Issue a hashed rotating refresh token belonging to a token family.
     *
     * @return array{token: string, expires_in: int, family_id: string}
     */
    public function issueRefreshToken(User $user, ?string $familyId = null, ?string $ip = null): array
    {
        $ttl = max(60, (int) config('modular.jwt.refresh_ttl_seconds', 604800));
        $family = $familyId ?: (string) Str::uuid();
        $plain = 'mosr_' . bin2hex(random_bytes(32));

        RefreshToken::create([
            'user_id' => $user->id,
            'family_id' => $family,
            'token_hash' => hash('sha256', $plain),
            'expires_at' => now()->addSeconds($ttl),
            'ip_address' => $ip,
            'created_at' => now(),
        ]);

        return [
            'token' => $plain,
            'expires_in' => $ttl,
            'family_id' => $family,
        ];
    }

    /**
     * Rotate a refresh token with reuse detection: replaying a rotated/revoked token revokes the family & user sessions.
     *
     * @return array{user: User, access: array{token: string, expires_in: int, jti: string}, refresh: array{token: string, expires_in: int, family_id: string}}|null
     */
    public function rotateRefreshToken(string $plainToken, ?string $ip = null): ?array
    {
        if ($plainToken === '') {
            return null;
        }

        $hash = hash('sha256', $plainToken);

        return DB::transaction(function () use ($hash, $ip): ?array {
            $record = RefreshToken::where('token_hash', $hash)->lockForUpdate()->first();
            if (!$record) {
                return null;
            }

            if ($record->rotated_at !== null || $record->revoked_at !== null) {
                RefreshToken::where('family_id', $record->family_id)
                    ->whereNull('revoked_at')
                    ->update(['revoked_at' => now()]);
                $this->revokeAllForUser($record->user_id);
                Log::warning('CAMS Security Alert: Refresh token reuse detected; revoked family and active sessions.', [
                    'user_id' => $record->user_id,
                    'family_id' => $record->family_id,
                    'ip' => $ip,
                ]);
                return null;
            }

            if ($record->expires_at->isPast()) {
                $record->revoked_at = now();
                $record->save();
                return null;
            }

            $user = User::where('id', $record->user_id)->where('status', 'active')->first();
            if (!$user) {
                RefreshToken::where('family_id', $record->family_id)
                    ->whereNull('revoked_at')
                    ->update(['revoked_at' => now()]);
                return null;
            }

            $record->rotated_at = now();
            $record->save();

            $newRefresh = $this->issueRefreshToken($user, $record->family_id, $ip);
            $newAccess = $this->issue($user);

            return [
                'user' => $user,
                'access' => $newAccess,
                'refresh' => $newRefresh,
            ];
        });
    }

    /**
     * Revoke an entire refresh token family (used on logout).
     */
    public function revokeRefreshToken(string $plainToken): void
    {
        if ($plainToken === '') {
            return;
        }

        $record = RefreshToken::where('token_hash', hash('sha256', $plainToken))->first();
        if (!$record) {
            return;
        }

        RefreshToken::where('family_id', $record->family_id)
            ->whereNull('revoked_at')
            ->update(['revoked_at' => now()]);
    }

    /**
     * Issue a short-lived scoped JWT usable ONLY for one module's BFF/assets (never Core/CAMS/Admin).
     *
     * @return array{token: string, expires_in: int, jti: string}
     */
    public function issueModuleToken(User $user, string $moduleId, int $ttlSeconds = 300): array
    {
        $ttl = max(30, min(900, $ttlSeconds));
        $issuer = (string) config('modular.jwt.issuer', 'modular-os-kernel');
        $algo = (string) config('modular.jwt.algo', 'HS256');
        $nowMs = (int) floor(microtime(true) * 1000);
        $now = intdiv($nowMs, 1000);

        $revokedBefore = $this->getUserRevokedBefore($user->id);
        if ($revokedBefore !== null) {
            $cutoffMs = $revokedBefore < 1_000_000_000_000 ? ($revokedBefore * 1000) : $revokedBefore;
            if ($nowMs <= $cutoffMs) {
                $nowMs = $cutoffMs + 1;
            }
        }

        $jti = (string) Str::uuid();
        $payload = [
            'iss' => $issuer,
            'aud' => "module:{$moduleId}",
            'typ' => 'module_access',
            'module_id' => $moduleId,
            'sub' => (string) $user->id,
            'user_id' => $user->id,
            'jti' => $jti,
            'email' => $user->email,
            'display_name' => $user->display_name,
            'role' => $user->global_role,
            'global_role' => $user->global_role,
            'iat' => $now,
            'iat_ms' => $nowMs,
            'exp' => $now + $ttl,
        ];

        return [
            'token' => JWT::encode($payload, $this->getSecret(), $algo),
            'expires_in' => $ttl,
            'jti' => $jti,
        ];
    }

    /**
     * Decode and validate signature, issuer, expiry, and jti/user-level revocation status.
     */
    public function decode(string $token, bool $allowModuleToken = false): object
    {
        $algo = (string) config('modular.jwt.algo', 'HS256');
        $expectedIssuer = (string) config('modular.jwt.issuer', 'modular-os-kernel');

        $decoded = JWT::decode($token, new Key($this->getSecret(), $algo));

        if (isset($decoded->iss) && $decoded->iss !== $expectedIssuer) {
            throw new UnexpectedValueException('Invalid token issuer.');
        }

        if (!$allowModuleToken && ($decoded->typ ?? '') === 'module_access') {
            throw new UnexpectedValueException('Scoped module tokens cannot access core endpoints.');
        }

        if (!empty($decoded->jti) && Cache::has(self::REVOKED_PREFIX . $decoded->jti)) {
            throw new UnexpectedValueException('Token has been revoked.');
        }

        $userId = $decoded->sub ?? $decoded->user_id ?? null;
        if ($userId !== null) {
            $revokedBefore = $this->getUserRevokedBefore($userId);
            if ($revokedBefore !== null) {
                $cutoffMs = $revokedBefore < 1_000_000_000_000 ? ($revokedBefore * 1000) : $revokedBefore;
                $tokenMs = isset($decoded->iat_ms) ? (int) $decoded->iat_ms : ((int) ($decoded->iat ?? 0) * 1000);
                if ($tokenMs <= $cutoffMs) {
                    throw new UnexpectedValueException('User session has been revoked.');
                }
            }
        }

        return $decoded;
    }

    /**
     * Revoke a single token by storing its jti until natural expiration.
     */
    public function revoke(string $token): void
    {
        try {
            $algo = (string) config('modular.jwt.algo', 'HS256');
            $decoded = JWT::decode($token, new Key($this->getSecret(), $algo));
        } catch (ExpiredException) {
            return;
        } catch (\Throwable) {
            return;
        }

        if (empty($decoded->jti)) {
            return;
        }

        $remaining = isset($decoded->exp) ? ((int) $decoded->exp - now()->timestamp) : 0;
        if ($remaining > 0) {
            Cache::put(self::REVOKED_PREFIX . $decoded->jti, true, $remaining);

            try {
                Redis::setex(self::REVOKED_PREFIX . $decoded->jti, $remaining, '1');
                Redis::publish(
                    self::REVOCATION_CHANNEL,
                    json_encode(['jti' => $decoded->jti, 'exp' => (int) ($decoded->exp ?? 0)])
                );
            } catch (\Throwable) {
                // Keep logout functional in test environments without Redis.
            }
        }
    }

    /**
     * Immediately invalidate all JWTs, refresh tokens, and active SSE streams belonging to a user.
     */
    public function revokeAllForUser(int|string $userId): void
    {
        $revokedBefore = (int) floor(microtime(true) * 1000);
        $ttl = max(60, (int) config('modular.jwt.ttl_seconds', 900));
        $key = self::USER_REVOKED_PREFIX . $userId;

        Cache::put($key, $revokedBefore, $ttl);

        try {
            RefreshToken::where('user_id', $userId)
                ->whereNull('revoked_at')
                ->update(['revoked_at' => now()]);
        } catch (\Throwable) {
            // Keep revocation functional even if refresh_tokens table is not migrated yet.
        }

        try {
            Redis::setex($key, $ttl, (string) $revokedBefore);
            Redis::publish(
                self::REVOCATION_CHANNEL,
                json_encode([
                    'user_id' => (string) $userId,
                    'revoked_before' => $revokedBefore,
                ])
            );
        } catch (\Throwable) {
            // Keep admin operations functional in test environments without Redis.
        }
    }

    /**
     * Decode a JWT and return the matching active User model, or null if invalid.
     */
    public function resolveActiveUser(string $token): ?User
    {
        try {
            $decoded = $this->decode($token);
        } catch (\Throwable) {
            return null;
        }

        $userId = $decoded->sub ?? $decoded->user_id ?? null;
        if (!$userId) {
            return null;
        }

        return User::where('id', $userId)
            ->where('status', 'active')
            ->first();
    }
}
