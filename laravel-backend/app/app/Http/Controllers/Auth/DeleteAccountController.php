<?php

namespace App\Http\Controllers\Auth;

use App\Http\Controllers\Controller;
use App\Http\Requests\Auth\DeleteAccountConfirmRequest;
use App\Http\Requests\Auth\DeleteAccountRequestRequest;
use App\Models\User;
use App\Notifications\AccountDeletedNotification;
use App\Notifications\AccountDeletionRequestNotification;
use Illuminate\Http\Response;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Str;
use Illuminate\Validation\ValidationException;

/**
 * Self-service account deletion — two-step (request + confirm) flow.
 *
 *   1. `POST /api/user/me/delete-request` — auth-gated. Validates
 *      current password + typed `delete <username>` string. Issues a
 *      single-use 30-min token, stores `Hash::make(rawToken)` in
 *      `account_deletion_tokens` keyed by email, emails the raw token
 *      to the user. Returns 204.
 *
 *   2. `POST /api/user/me/delete-confirm` — auth-gated. Validates the
 *      token + email; the email parameter must match the authenticated
 *      session's user (the link is bound, NOT a magic-login). Runs the
 *      explicit ordered cascade transaction (children before parents
 *      so RESTRICT FKs are never tripped), invalidates session +
 *      Sanctum tokens, returns 204.
 *
 * Hard invariants:
 *   - Token stored hashed; verified via Hash::check (constant time).
 *   - Token TTL 30 minutes; expired rows burned on access.
 *   - Email-on-link must match session user (anti-link-replay across
 *     accounts).
 *   - Cascade in single DB::transaction — partial state impossible.
 *   - AccountDeletedNotification fires INSIDE the transaction, AFTER
 *     every cascade step succeeds, BEFORE the user row's email column
 *     is wiped — so a mid-cascade rollback never produces a misleading
 *     receipt.
 */
class DeleteAccountController extends Controller
{
    private const TOKEN_EXPIRY_MINUTES = 30;

    public function request(DeleteAccountRequestRequest $req): Response
    {
        $user = $req->user();

        $raw = Str::random(64);
        $hash = Hash::make($raw);

        DB::table('account_deletion_tokens')->updateOrInsert(
            ['email' => $user->email],
            ['token' => $hash, 'created_at' => now()]
        );

        $user->notify(new AccountDeletionRequestNotification($raw));

        return response()->noContent();
    }

    public function confirm(DeleteAccountConfirmRequest $req): Response
    {
        $user = $req->user();
        $email = (string) $req->validated('email');
        $rawToken = (string) $req->validated('token');

        // Email-on-link must match the authenticated user's email.
        // Without this gate, a user could click a link issued for a
        // different account in a session for *their own* account and
        // delete *their own* data with someone else's token — confusing
        // at best, vector for cross-account griefing at worst.
        if ($email !== $user->email) {
            throw ValidationException::withMessages([
                'token' => ['This link is invalid or has expired.'],
            ]);
        }

        $row = DB::table('account_deletion_tokens')->where('email', $email)->first();

        if ($row === null || ! Hash::check($rawToken, $row->token)) {
            throw ValidationException::withMessages([
                'token' => ['This link is invalid or has expired.'],
            ]);
        }

        if (Carbon::parse($row->created_at)->addMinutes(self::TOKEN_EXPIRY_MINUTES)->isPast()) {
            // Burn the expired row so a lurker cannot keep probing it.
            DB::table('account_deletion_tokens')->where('email', $email)->delete();
            throw ValidationException::withMessages([
                'token' => ['This link is invalid or has expired.'],
            ]);
        }

        // Token valid — fire the cascade.
        $this->cascadeDelete($user);

        // Clear session + regenerate CSRF token. The Sanctum cookie is
        // tied to the session id; invalidating the session implicitly
        // invalidates the cookie's auth value.
        $req->session()->invalidate();
        $req->session()->regenerateToken();

        return response()->noContent();
    }

    /**
     * Explicit ordered cascade. Children before parents so RESTRICT
     * FKs are never tripped. Single transaction — any failure rolls
     * back the entire cascade. Adding a new asset type to the system
     * MUST update this method explicitly (the order is the contract).
     *
     * Order (top → bottom):
     *   1. Workout logs (cascade chain takes their exercise-log rows).
     *   2. Active programs (own table; nullOnDelete on workout_logs FK).
     *   3. Stars given by the user.
     *   4. Follows (both directions).
     *   5. Idempotency keys.
     *   6. Programs → cascades program_commits, program_days,
     *      program_day_items.
     *   7. Workouts → cascades workout_commits, workout_blocks,
     *      workout_block_exercise.
     *   8. Exercise bundles → cascades bundle_commits, bundle_exercise.
     *   9. Exercises (now safe — every block_exercise / bundle_exercise
     *      / log row that referenced them is already gone).
     *  10. Account-deletion-tokens (the row that authorised this).
     *  11. Sessions (no FK, manual cleanup).
     *  12. Sanctum tokens (morph columns, no FK).
     *  13. Final receipt notification — last step before user row dies.
     *  14. User row — `forceDelete()` guards against a future
     *      SoftDeletes trait sneaking in.
     */
    private function cascadeDelete(User $user): void
    {
        DB::transaction(function () use ($user) {
            // 1. Workout logs.
            DB::table('workout_logs')->where('user_id', $user->id)->delete();

            // 2. Active programs.
            DB::table('user_active_programs')->where('user_id', $user->id)->delete();

            // 3-5. Per-user relations.
            DB::table('stars')->where('user_id', $user->id)->delete();
            DB::table('follows')->where('follower_id', $user->id)->delete();
            DB::table('follows')->where('following_id', $user->id)->delete();
            DB::table('idempotency_keys')->where('user_id', $user->id)->delete();

            // 6. Owned programs (cascades program_commits + days + day_items).
            //    `forceDelete()` is required: Program/Workout/Bundle/Exercise
            //    models all use SoftDeletes, so plain `delete()` would only
            //    set `deleted_at` and leave the row in place — the DB-level
            //    FK cascade would never fire and child rows would be
            //    orphaned (then later trip RESTRICT during the User-level
            //    cascade).
            $user->programs()->forceDelete();

            // 7. Owned workouts (cascades workout_commits + blocks + block_exercise).
            $user->workouts()->forceDelete();

            // 8. Owned bundles (cascades bundle_commits + bundle_exercise).
            $user->bundles()->forceDelete();

            // 9. Owned exercises — safe to delete now that every reference
            //    (workout block_exercise, bundle_exercise, exercise_logs)
            //    is already gone.
            $user->exercises()->forceDelete();

            // 10. Token row (single-use; we just consumed it).
            DB::table('account_deletion_tokens')->where('email', $user->email)->delete();

            // 11. Web sessions.
            DB::table('sessions')->where('user_id', $user->id)->delete();

            // 12. Sanctum personal-access tokens (morph polymorphic).
            DB::table('personal_access_tokens')
                ->where('tokenable_type', User::class)
                ->where('tokenable_id', $user->id)
                ->delete();

            // 13. Final receipt — fires inside the transaction, after every
            //     cascade step has succeeded, before the user row is wiped.
            //     Mid-cascade rollback never lets this email out.
            $user->notify(new AccountDeletedNotification());

            // 14. User row. `forceDelete()` guards against a future
            //     SoftDeletes trait sneaking onto User without anyone
            //     remembering to update the cascade contract.
            $user->forceDelete();
        });
    }
}
