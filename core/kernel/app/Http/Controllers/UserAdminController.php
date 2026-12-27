<?php

namespace App\Http\Controllers;

use App\Models\AuditLog;
use App\Models\User;
use App\Services\JwtTokenService;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Symfony\Component\HttpFoundation\Response;

/**
 * UserAdminController: RBAC account management for super_admin users.
 */
class UserAdminController extends Controller
{
    public function __construct(protected JwtTokenService $jwt)
    {
    }

    public function index()
    {
        $users = User::orderBy('id', 'desc')->get();
        return response()->json([
            'success' => true,
            'users' => $users,
        ]);
    }

    public function store(Request $request)
    {
        if (is_string($request->input('email'))) {
            $request->merge(['email' => strtolower(trim($request->input('email')))]);
        }

        $validated = $request->validate([
            'email' => ['required', 'email', 'max:150', 'unique:users,email'],
            'password' => ['required', 'string', 'min:10', 'max:128'],
            'display_name' => ['required', 'string', 'max:100'],
            'global_role' => ['required', 'in:user,admin,super_admin'],
            'status' => ['nullable', 'in:active,inactive,banned'],
        ]);

        $user = User::create([
            'email' => $validated['email'],
            'password' => Hash::make($validated['password']),
            'display_name' => trim($validated['display_name']),
            'global_role' => $validated['global_role'],
            'status' => $validated['status'] ?? 'active',
        ]);

        AuditLog::record($request, 'user.created', 'user', (string) $user->id, [
            'email' => $user->email,
            'global_role' => $user->global_role,
        ]);

        return response()->json([
            'success' => true,
            'message' => "Created user [{$user->email}].",
            'user' => $user,
        ], Response::HTTP_CREATED);
    }

    public function update(Request $request, $id)
    {
        $user = User::findOrFail($id);
        $validated = $request->validate([
            'display_name' => ['sometimes', 'required', 'string', 'max:100'],
            'global_role' => ['sometimes', 'required', 'in:user,admin,super_admin'],
            'status' => ['sometimes', 'required', 'in:active,inactive,banned'],
            'password' => ['sometimes', 'nullable', 'string', 'min:10', 'max:128'],
        ]);

        $result = DB::transaction(function () use ($request, $id, $validated) {
            $lockedUser = User::where('id', $id)->lockForUpdate()->firstOrFail();
            $nextRole = $validated['global_role'] ?? $lockedUser->global_role;
            $nextStatus = $validated['status'] ?? $lockedUser->status;

            if ($lockedUser->id === $request->user()?->id && ($nextRole !== 'super_admin' || $nextStatus !== 'active')) {
                return ['error' => 'SELF_LOCKOUT_PREVENTED', 'message' => 'You cannot demote or suspend your own super_admin account.'];
            }

            $losingSuperAdmin = $lockedUser->global_role === 'super_admin'
                && $lockedUser->status === 'active'
                && ($nextRole !== 'super_admin' || $nextStatus !== 'active');

            if ($losingSuperAdmin) {
                $hasOther = User::where('global_role', 'super_admin')
                    ->where('status', 'active')
                    ->where('id', '!=', $lockedUser->id)
                    ->lockForUpdate()
                    ->exists();
                if (!$hasOther) {
                    return ['error' => 'LAST_SUPER_ADMIN', 'message' => 'At least one active super_admin account must remain.'];
                }
            }

            $updates = [];
            if (array_key_exists('display_name', $validated)) {
                $updates['display_name'] = trim($validated['display_name']);
            }
            if (array_key_exists('global_role', $validated)) {
                $updates['global_role'] = $validated['global_role'];
            }
            if (array_key_exists('status', $validated)) {
                $updates['status'] = $validated['status'];
            }
            if (!empty($validated['password'])) {
                $updates['password'] = Hash::make($validated['password']);
            }

            $shouldRevoke = $nextRole !== $lockedUser->global_role
                || $nextStatus !== 'active'
                || !empty($validated['password']);

            $lockedUser->update($updates);
            return ['user' => $lockedUser->fresh(), 'fields' => array_keys($updates), 'revoke' => $shouldRevoke];
        });

        if (isset($result['error'])) {
            return response()->json([
                'success' => false,
                'error_code' => $result['error'],
                'message' => $result['message'],
            ], Response::HTTP_UNPROCESSABLE_ENTITY);
        }

        $user = $result['user'];
        if ($result['revoke']) {
            $this->jwt->revokeAllForUser($user->id);
        }

        AuditLog::record($request, 'user.updated', 'user', (string) $user->id, [
            'fields' => $result['fields'],
            'global_role' => $user->global_role,
            'status' => $user->status,
            'sessions_revoked' => $result['revoke'],
        ]);

        return response()->json([
            'success' => true,
            'message' => "Updated user [{$user->email}].",
            'user' => $user,
        ]);
    }

    public function destroy(Request $request, $id)
    {
        $result = DB::transaction(function () use ($request, $id) {
            $user = User::where('id', $id)->lockForUpdate()->firstOrFail();

            if ($user->id === $request->user()?->id) {
                return ['error' => 'SELF_LOCKOUT_PREVENTED', 'message' => 'You cannot delete your own account.'];
            }

            if ($user->global_role === 'super_admin' && $user->status === 'active') {
                $hasOther = User::where('global_role', 'super_admin')
                    ->where('status', 'active')
                    ->where('id', '!=', $user->id)
                    ->lockForUpdate()
                    ->exists();
                if (!$hasOther) {
                    return ['error' => 'LAST_SUPER_ADMIN', 'message' => 'At least one active super_admin account must remain.'];
                }
            }

            $email = $user->email;
            $userId = (string) $user->id;
            $user->delete();
            return ['email' => $email, 'user_id' => $userId];
        });

        if (isset($result['error'])) {
            return response()->json([
                'success' => false,
                'error_code' => $result['error'],
                'message' => $result['message'],
            ], Response::HTTP_UNPROCESSABLE_ENTITY);
        }

        $this->jwt->revokeAllForUser($result['user_id']);
        AuditLog::record($request, 'user.deleted', 'user', $result['user_id'], ['email' => $result['email']]);

        return response()->json([
            'success' => true,
            'message' => "Deleted user [{$result['email']}].",
        ]);
    }
}
