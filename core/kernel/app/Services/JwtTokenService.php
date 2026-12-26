<?php

namespace App\Services;

use App\Models\User;
use Firebase\JWT\ExpiredException;
use Firebase\JWT\JWT;
use Firebase\JWT\Key;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\Redis;
use Illuminate\Support\Str;
use RuntimeException;
use UnexpectedValueException;

/**
 * JwtTokenService: Centralized JWT issuance, verification, and revocation for CAMS.
 */
class JwtTokenService
{
    public const REVOKED_PREFIX = 'cams:revoked:';
    public const REVOCATION_CHANNEL = 'modular_os_auth_revocations';

    public function getSecret(): string
    {
        $secret = (string) config('modular.jwt.secret', '');
        if (strlen($secret) < 32) {
            throw new RuntimeException('JWT_SECRET is not configured or too short (minimum 32 characters required).');
        }

        return $secret;
    }

    /**
     * Issue a signed HS256 JWT containing a unique jti for revocation support.
     *
     * @return array{token: string, expires_in: int, jti: string}
     */
    public function issue(User $user): array
    {
        $ttl = (int) config('modular.jwt.ttl_seconds', 28800);
        $issuer = (string) config('modular.jwt.issuer', 'modular-os-kernel');
        $algo = (string) config('modular.jwt.algo', 'HS256');
        $now = now()->timestamp;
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
            'exp' => $now + $ttl,
        ];

        return [
            'token' => JWT::encode($payload, $this->getSecret(), $algo),
            'expires_in' => $ttl,
            'jti' => $jti,
        ];
    }

    /**
     * Decode and validate signature, issuer, expiry, and revocation status.
     */
    public function decode(string $token): object
    {
        $algo = (string) config('modular.jwt.algo', 'HS256');
        $expectedIssuer = (string) config('modular.jwt.issuer', 'modular-os-kernel');

        $decoded = JWT::decode($token, new Key($this->getSecret(), $algo));

        if (isset($decoded->iss) && $decoded->iss !== $expectedIssuer) {
            throw new UnexpectedValueException('Invalid token issuer.');
        }

        if (!empty($decoded->jti) && Cache::has(self::REVOKED_PREFIX . $decoded->jti)) {
            throw new UnexpectedValueException('Token has been revoked.');
        }

        return $decoded;
    }

    /**
     * Revoke a token by storing its jti in cache until its natural expiration.
     */
    public function revoke(string $token): void
    {
        try {
            $algo = (string) config('modular.jwt.algo', 'HS256');
            $decoded = JWT::decode($token, new Key($this->getSecret(), $algo));
        } catch (ExpiredException) {
            // Already expired tokens do not need to be added to the denylist.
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
