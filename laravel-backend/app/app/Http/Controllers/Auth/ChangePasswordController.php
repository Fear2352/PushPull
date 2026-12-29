<?php

namespace App\Http\Controllers\Auth;

use App\Http\Controllers\Controller;
use App\Http\Requests\Auth\ChangePasswordRequest;
use Illuminate\Http\JsonResponse;
use Illuminate\Support\Facades\Auth;

class ChangePasswordController extends Controller
{
    /**
     * Change the authenticated user's password.
     *
     * The new password is hashed by the User model's `password` cast (`hashed`).
     * Other sessions are invalidated automatically per the auth-hardening
     * rollout (2026-04-25) — `Auth::guard('web')->logoutOtherDevices()`
     * re-hashes the password so the `AuthenticateSession` middleware fails
     * any other session whose stored `password_hash_web` does not match.
     * The current session is preserved by design.
     *
     * Idempotent: PUT replays the same operation. Always returns 200.
     */
    public function __invoke(ChangePasswordRequest $request): JsonResponse
    {
        $user = $request->user();
        $newPassword = (string) $request->validated('password');

        $user->password = $newPassword;
        $user->save();

        // Invalidate all OTHER sessions. The current session stays active —
        // `logoutOtherDevices` preserves it by re-hashing the password and
        // updating the current request's session metadata in place.
        Auth::guard('web')->logoutOtherDevices($newPassword);

        return response()->json([
            'message' => 'Password updated successfully. All other sessions have been signed out.',
        ]);
    }
}
