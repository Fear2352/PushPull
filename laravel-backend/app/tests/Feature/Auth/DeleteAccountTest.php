<?php

namespace Tests\Feature\Auth;

use App\Models\Exercise;
use App\Models\User;
use App\Notifications\AccountDeletedNotification;
use App\Notifications\AccountDeletionRequestNotification;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Facades\Notification;
use Illuminate\Support\Str;
use Tests\Concerns\CreatesAssets;
use Tests\TestCase;

/**
 * Tests for `POST /user/me/delete-request` and
 * `POST /user/me/delete-confirm`.
 *
 * Two-step flow: dialog payload (password + typed string) issues a
 * 30-min email token; clicking the link runs the explicit ordered
 * cascade transaction. Hard invariants under test:
 *  - Token stored hashed, single-use, expires in 30 min.
 *  - Email-on-link must match session user (anti-link-replay).
 *  - Cascade removes every owned asset, every per-user log/relation,
 *    every session and access-token row, AND the user row itself.
 *  - Other users' forks of the deletee's assets stay intact (they are
 *    deep-copy independent repos after the fork rework).
 */
class DeleteAccountTest extends TestCase
{
    use RefreshDatabase, CreatesAssets;

    private function seedToken(string $email, ?Carbon $createdAt = null): string
    {
        $raw = Str::random(64);
        DB::table('account_deletion_tokens')->updateOrInsert(
            ['email' => $email],
            [
                'email' => $email,
                'token' => Hash::make($raw),
                'created_at' => $createdAt ?? now(),
            ]
        );

        return $raw;
    }

    public function test_happy_path_request_and_confirm_round_trip(): void
    {
        $this->seedLookups();
        Notification::fake();

        $user = User::factory()->create([
            'username' => 'paragh',
            'email' => 'paragh@example.com',
            'password' => 'correct-password',
        ]);

        // Step 1 — request: 204 + token persisted + email queued.
        $request = $this->actingAs($user)->postJson('/user/me/delete-request', [
            'password' => 'correct-password',
            'confirmation' => 'delete paragh',
        ]);
        $request->assertNoContent();

        $row = DB::table('account_deletion_tokens')->where('email', $user->email)->first();
        $this->assertNotNull($row);
        $this->assertNotEquals('correct-password', $row->token);

        Notification::assertSentTo(
            [$user],
            AccountDeletionRequestNotification::class
        );

        // Step 2 — confirm: re-actingAs (request->confirm flow, not a
        // chained session). Use the raw token from the assert-captured
        // notification.
        $sent = Notification::sent($user, AccountDeletionRequestNotification::class)->first();
        $rawToken = $sent->token;

        $confirm = $this->actingAs($user)->postJson('/user/me/delete-confirm', [
            'token' => $rawToken,
            'email' => $user->email,
        ]);
        $confirm->assertNoContent();

        // User row gone. Token row gone. Receipt email sent.
        $this->assertDatabaseMissing('users', ['id' => $user->id]);
        $this->assertDatabaseMissing('account_deletion_tokens', ['email' => 'paragh@example.com']);
        Notification::assertSentTo([$user], AccountDeletedNotification::class);
    }

    public function test_request_wrong_password_returns_422(): void
    {
        Notification::fake();
        $user = User::factory()->create([
            'username' => 'paragh',
            'password' => 'correct-password',
        ]);

        $response = $this->actingAs($user)->postJson('/user/me/delete-request', [
            'password' => 'wrong-password',
            'confirmation' => 'delete paragh',
        ]);

        $response->assertStatus(422);
        $response->assertJsonValidationErrors(['password']);
        $this->assertDatabaseMissing('account_deletion_tokens', ['email' => $user->email]);
        Notification::assertNothingSent();
    }

    public function test_request_wrong_confirmation_string_returns_422(): void
    {
        Notification::fake();
        $user = User::factory()->create([
            'username' => 'paragh',
            'password' => 'correct-password',
        ]);

        $response = $this->actingAs($user)->postJson('/user/me/delete-request', [
            'password' => 'correct-password',
            'confirmation' => 'DELETE paragh', // wrong case
        ]);

        $response->assertStatus(422);
        $response->assertJsonValidationErrors(['confirmation']);
        $this->assertDatabaseMissing('account_deletion_tokens', ['email' => $user->email]);
        Notification::assertNothingSent();
    }

    public function test_confirm_invalid_token_returns_422_and_burns_nothing_else(): void
    {
        $user = User::factory()->create([
            'username' => 'paragh',
            'email' => 'paragh@example.com',
        ]);
        $this->seedToken('paragh@example.com');

        $response = $this->actingAs($user)->postJson('/user/me/delete-confirm', [
            'token' => str_repeat('x', 64),
            'email' => 'paragh@example.com',
        ]);

        $response->assertStatus(422);
        $response->assertJsonValidationErrors(['token']);
        // User still exists — bad token is not destructive.
        $this->assertDatabaseHas('users', ['id' => $user->id]);
        // Real token row stays — re-issue is via /delete-request, not by
        // probing /delete-confirm.
        $this->assertDatabaseHas('account_deletion_tokens', ['email' => 'paragh@example.com']);
    }

    public function test_confirm_expired_token_returns_422_and_burns_row(): void
    {
        $user = User::factory()->create([
            'username' => 'paragh',
            'email' => 'paragh@example.com',
        ]);
        // 31 minutes ago — past the 30-min TTL.
        $raw = $this->seedToken('paragh@example.com', now()->subMinutes(31));

        $response = $this->actingAs($user)->postJson('/user/me/delete-confirm', [
            'token' => $raw,
            'email' => 'paragh@example.com',
        ]);

        $response->assertStatus(422);
        $response->assertJsonValidationErrors(['token']);
        $this->assertDatabaseHas('users', ['id' => $user->id]);
        // Expired row burned.
        $this->assertDatabaseMissing('account_deletion_tokens', ['email' => 'paragh@example.com']);
    }

    public function test_confirm_email_mismatch_returns_422(): void
    {
        $userA = User::factory()->create([
            'username' => 'alice',
            'email' => 'alice@example.com',
        ]);
        User::factory()->create([
            'username' => 'bob',
            'email' => 'bob@example.com',
        ]);
        $raw = $this->seedToken('bob@example.com');

        // Alice (logged in) tries to consume a token issued for Bob.
        $response = $this->actingAs($userA)->postJson('/user/me/delete-confirm', [
            'token' => $raw,
            'email' => 'bob@example.com',
        ]);

        $response->assertStatus(422);
        $response->assertJsonValidationErrors(['token']);
        $this->assertDatabaseHas('users', ['id' => $userA->id]);
    }

    public function test_confirm_unauthenticated_returns_401(): void
    {
        $raw = $this->seedToken('ghost@example.com');

        $response = $this->postJson('/user/me/delete-confirm', [
            'token' => $raw,
            'email' => 'ghost@example.com',
        ]);

        $response->assertStatus(401);
    }

    public function test_cascade_removes_workout_logs_and_their_referenced_exercises(): void
    {
        $this->seedLookups();
        $user = User::factory()->create([
            'username' => 'paragh',
            'email' => 'paragh@example.com',
            'password' => 'correct-password',
        ]);

        // User owns a workout + exercise; logs reference the exercise.
        $exercise = $this->makeExercise($user);
        $workout = $this->makeWorkout($user);
        $workoutCommit = $this->makeWorkoutCommit($workout);

        $logId = DB::table('workout_logs')->insertGetId([
            'user_id' => $user->id,
            'workout_commit_id' => $workoutCommit->id,
            'performed_at' => now(),
            'user_log_index' => 1,
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        $raw = $this->seedToken('paragh@example.com');

        $response = $this->actingAs($user)->postJson('/user/me/delete-confirm', [
            'token' => $raw,
            'email' => 'paragh@example.com',
        ]);
        $response->assertNoContent();

        $this->assertDatabaseMissing('workout_logs', ['id' => $logId]);
        // Exercise was force-deleted (cascade step 9), so the row is gone.
        $this->assertDatabaseMissing('exercises', ['id' => $exercise->id]);
        $this->assertDatabaseMissing('workouts', ['id' => $workout->id]);
        $this->assertDatabaseMissing('workout_commits', ['id' => $workoutCommit->id]);
    }

    public function test_cascade_removes_owned_repos_and_commits(): void
    {
        $this->seedLookups();
        $user = User::factory()->create([
            'username' => 'paragh',
            'email' => 'paragh@example.com',
        ]);

        $exercise = $this->makeExercise($user);
        $bundle = $this->makeBundle($user);
        $bundleCommit = $this->makeBundleCommit($bundle);
        $workout = $this->makeWorkout($user);
        $workoutCommit = $this->makeWorkoutCommit($workout);
        $program = $this->makeProgram($user);
        $programCommit = $this->makeProgramCommit($program);

        $raw = $this->seedToken('paragh@example.com');

        $this->actingAs($user)->postJson('/user/me/delete-confirm', [
            'token' => $raw,
            'email' => 'paragh@example.com',
        ])->assertNoContent();

        $this->assertDatabaseMissing('exercises', ['id' => $exercise->id]);
        $this->assertDatabaseMissing('exercise_bundles', ['id' => $bundle->id]);
        $this->assertDatabaseMissing('exercise_bundle_commits', ['id' => $bundleCommit->id]);
        $this->assertDatabaseMissing('workouts', ['id' => $workout->id]);
        $this->assertDatabaseMissing('workout_commits', ['id' => $workoutCommit->id]);
        $this->assertDatabaseMissing('programs', ['id' => $program->id]);
        $this->assertDatabaseMissing('program_commits', ['id' => $programCommit->id]);
    }

    public function test_cascade_does_not_destroy_other_users_forks(): void
    {
        $this->seedLookups();
        $userA = User::factory()->create([
            'username' => 'alice',
            'email' => 'alice@example.com',
        ]);
        $userB = User::factory()->create([
            'username' => 'bob',
            'email' => 'bob@example.com',
        ]);

        // Alice owns the origin exercise; Bob's exercise is a deep-copy
        // fork (independent row) with `forked_origin_id` pointing at
        // Alice's. The R2 fork rework guarantees independence — so
        // Bob's row must survive Alice's deletion.
        $aliceExercise = $this->makeExercise($userA);
        $bobFork = Exercise::create([
            'name' => 'Bench Press (forked)',
            'description' => $aliceExercise->description,
            'created_by' => $userB->id,
            'visibility_type_id' => $this->visibilityId('public'),
            'is_library' => true,
            'is_forked' => true,
            'forked_origin_id' => $aliceExercise->id,
        ]);

        $raw = $this->seedToken('alice@example.com');
        $this->actingAs($userA)->postJson('/user/me/delete-confirm', [
            'token' => $raw,
            'email' => 'alice@example.com',
        ])->assertNoContent();

        // Alice gone, her exercise gone.
        $this->assertDatabaseMissing('users', ['id' => $userA->id]);
        $this->assertDatabaseMissing('exercises', ['id' => $aliceExercise->id]);

        // Bob's fork still exists; forked_origin_id is now NULL via the
        // existing nullOnDelete FK constraint. is_forked stays true —
        // it's a content fact, not a referential one.
        $bobForkAfter = Exercise::withTrashed()->find($bobFork->id);
        $this->assertNotNull($bobForkAfter);
        $this->assertNull($bobForkAfter->forked_origin_id);
        $this->assertTrue((bool) $bobForkAfter->is_forked);
    }

    public function test_cascade_removes_personal_access_token_rows(): void
    {
        // Note: User does NOT use the Sanctum HasApiTokens trait — token
        // issuance is not currently used by the app. The cascade still
        // wipes personal_access_tokens defensively (in case the trait is
        // added later). This test inserts a row directly to verify the
        // cleanup path; it does NOT exercise the issued-token-rejection
        // flow because there is no app code path that issues a token.
        $user = User::factory()->create([
            'username' => 'paragh',
            'email' => 'paragh@example.com',
        ]);

        DB::table('personal_access_tokens')->insert([
            'tokenable_type' => User::class,
            'tokenable_id' => $user->id,
            'name' => 'test-token',
            'token' => hash('sha256', 'test-raw-token'),
            'abilities' => '["*"]',
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        $raw = $this->seedToken('paragh@example.com');
        $this->actingAs($user)->postJson('/user/me/delete-confirm', [
            'token' => $raw,
            'email' => 'paragh@example.com',
        ])->assertNoContent();

        $this->assertDatabaseMissing('personal_access_tokens', [
            'tokenable_type' => User::class,
            'tokenable_id' => $user->id,
        ]);
    }

    public function test_request_is_idempotent_overwrites_prior_token(): void
    {
        Notification::fake();
        $user = User::factory()->create([
            'username' => 'paragh',
            'email' => 'paragh@example.com',
            'password' => 'correct-password',
        ]);

        // First request — issues token A.
        $this->actingAs($user)->postJson('/user/me/delete-request', [
            'password' => 'correct-password',
            'confirmation' => 'delete paragh',
        ])->assertNoContent();

        $tokenAHash = DB::table('account_deletion_tokens')->where('email', $user->email)->value('token');

        // Second request — issues token B; only B should validate.
        $this->actingAs($user)->postJson('/user/me/delete-request', [
            'password' => 'correct-password',
            'confirmation' => 'delete paragh',
        ])->assertNoContent();

        $tokenBHash = DB::table('account_deletion_tokens')->where('email', $user->email)->value('token');

        $this->assertNotSame($tokenAHash, $tokenBHash, 'second request should overwrite the prior token row');

        // Only one row in flight per email (PK on email).
        $this->assertSame(1, DB::table('account_deletion_tokens')->where('email', $user->email)->count());

        Notification::assertSentToTimes($user, AccountDeletionRequestNotification::class, 2);
    }
}
