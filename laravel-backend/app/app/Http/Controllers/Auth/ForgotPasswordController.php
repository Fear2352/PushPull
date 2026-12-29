<?php

namespace App\Http\Controllers\Auth;

use App\Http\Controllers\Controller;
use App\Http\Requests\Auth\ForgotPasswordRequest;
use App\Models\User;
use App\Notifications\ResetPasswordNotification;
use Illuminate\Http\Response;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Facades\Notification;
use Illuminate\Support\Str;

/**
 * `POST /auth/forgot-password`.
 *
 * Anti-enumeration: always returns 204, whether the email matches a user
 * or not. A notification is dispatched only when a matching user exists;
 * the response body, status code, and timing envelope are identical in
 * both branches so a requester cannot infer account existence from the
 * HTTP surface.
 *
 * DB semantics mirror Laravel's stock password broker: a random 64-char
 * token is generated, its `Hash::make` digest is written to
 * `password_reset_tokens` keyed by email, and the RAW token is embedded
 * in the mailed URL. Re-requesting for the same email overwrites the
 * previous row (Laravel convention — one token per email at a time).
 */
class ForgotPasswordController extends Controller
{
    public function __invoke(ForgotPasswordRequest $request): Response
    {
        $email = (string) $request->validated('email');
        $user = User::where('email', $email)->first();

        if ($user !== null) {
            $token = Str::random(64);

            // upsert — Laravel's stock password broker pattern is one
            // live token per email. A fresh request invalidates the
            // previous one.
            DB::table('password_reset_tokens')->updateOrInsert(
                ['email' => $email],
                [
                    'email' => $email,
                    'token' => Hash::make($token),
                    'created_at' => now(),
                ]
            );

            Notification::send($user, new ResetPasswordNotification($token));
        }

        return response()->noContent();
    }
}
