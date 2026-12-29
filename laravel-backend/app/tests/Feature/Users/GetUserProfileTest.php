<?php

namespace Tests\Feature\Users;

use App\Models\Follow;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Tests\Concerns\CreatesAssets;
use Tests\TestCase;

/**
 * Regression tests for `GET /users/{username}`.
 *
 * Locks the public profile response shape against silent regressions:
 *
 *  - `bio` is exposed (added in Phase 8 backend additions, Audit 20)
 *  - `is_following` is exposed when an authenticated viewer hits the route
 *    (already present from a prior phase, but the frontend Phase 8 profile
 *    page depends on it for the Follow/Unfollow button state — locking it
 *    here prevents accidental removal)
 *  - `is_following` is OMITTED for unauthenticated viewers (the resource
 *    uses `$this->when(isset(...))`, so the field should not appear at all
 *    rather than being `null`)
 */
class GetUserProfileTest extends TestCase
{
    use CreatesAssets;
    use RefreshDatabase;

    /** Default authenticated viewer — auth-wall unification (2026-04-28). */
    protected User $viewer;

    protected function setUp(): void
    {
        parent::setUp();
        $this->seedLookups();
        $this->viewer = User::factory()->create();
        $this->actingAs($this->viewer);
    }

    public function test_response_includes_bio_field(): void
    {
        $user = User::factory()->create([
            'username' => 'alice',
            'bio' => 'Powerlifter, into hypertrophy programming.',
        ]);

        $response = $this->getJson('/users/alice');

        $response->assertOk();
        $response->assertJsonPath('data.bio', 'Powerlifter, into hypertrophy programming.');
        $response->assertJsonStructure([
            'data' => [
                'id',
                'username',
                'bio',
                'created_at',
                'exercise_count',
                'exercise_bundle_count',
                'workout_count',
                'program_count',
                'follower_count',
                'following_count',
            ],
        ]);
    }

    public function test_bio_is_null_when_unset(): void
    {
        User::factory()->create(['username' => 'bob', 'bio' => null]);

        $response = $this->getJson('/users/bob');

        $response->assertOk();
        $response->assertJsonPath('data.bio', null);
    }

    public function test_is_following_is_true_for_followed_user(): void
    {
        $alice = User::factory()->create(['username' => 'alice']);
        $bob = User::factory()->create(['username' => 'bob']);
        Follow::create(['follower_id' => $alice->id, 'following_id' => $bob->id]);

        $response = $this->actingAs($alice)->getJson('/users/bob');

        $response->assertOk();
        $response->assertJsonPath('data.is_following', true);
    }

    public function test_is_following_is_false_for_unfollowed_user(): void
    {
        $alice = User::factory()->create(['username' => 'alice']);
        User::factory()->create(['username' => 'bob']);

        $response = $this->actingAs($alice)->getJson('/users/bob');

        $response->assertOk();
        $response->assertJsonPath('data.is_following', false);
    }

    public function test_is_following_is_always_projected_post_auth_wall_unification(): void
    {
        // Auth-wall unification (2026-04-28): every viewer is now authenticated,
        // so `is_following` is always projected. Stranger viewing bob who they
        // do not follow → is_following = false.
        User::factory()->create(['username' => 'bob']);

        $response = $this->getJson('/users/bob');

        $response->assertOk();
        $response->assertJsonPath('data.is_following', false);
    }

    public function test_unauthenticated_request_returns_401(): void
    {
        // Auth-wall unification (2026-04-28): the route is auth:sanctum-gated.
        User::factory()->create(['username' => 'bob']);

        \Auth::logout();
        $this->getJson('/users/bob')->assertStatus(401);
    }

    public function test_404_for_unknown_username(): void
    {
        $response = $this->getJson('/users/nobody');

        $response->assertStatus(404);
    }

    public function test_asset_counts_reflect_public_library_assets_for_other_viewer(): void
    {
        $owner = User::factory()->create(['username' => 'alice']);

        // Two public library exercises — both should count for any viewer.
        $this->makeExercise($owner, visibility: 'public', isLibrary: true);
        $this->makeExercise($owner, visibility: 'public', isLibrary: true);
        // One private library exercise — only the owner sees this in the count.
        $this->makeExercise($owner, visibility: 'private', isLibrary: true);
        // One public NON-library exercise — excluded from every count (mirrors the list endpoints).
        $this->makeExercise($owner, visibility: 'public', isLibrary: false);

        // One public library bundle + one private = 1 for others, 2 for owner.
        $this->makeBundle($owner, visibility: 'public', isLibrary: true);
        $this->makeBundle($owner, visibility: 'private', isLibrary: true);

        // Three public library workouts.
        $this->makeWorkout($owner, visibility: 'public', isLibrary: true);
        $this->makeWorkout($owner, visibility: 'public', isLibrary: true);
        $this->makeWorkout($owner, visibility: 'public', isLibrary: true);

        // One public library program.
        $this->makeProgram($owner, visibility: 'public', isLibrary: true);

        $response = $this->getJson('/users/alice');

        $response->assertOk();
        // Other viewer (unauthenticated) — public library only.
        $response->assertJsonPath('data.exercise_count', 2);
        $response->assertJsonPath('data.exercise_bundle_count', 1);
        $response->assertJsonPath('data.workout_count', 3);
        $response->assertJsonPath('data.program_count', 1);
    }

    public function test_asset_counts_include_private_library_assets_for_own_profile(): void
    {
        $owner = User::factory()->create(['username' => 'alice']);

        $this->makeExercise($owner, visibility: 'public', isLibrary: true);
        $this->makeExercise($owner, visibility: 'private', isLibrary: true);
        $this->makeExercise($owner, visibility: 'public', isLibrary: false);

        $this->makeBundle($owner, visibility: 'public', isLibrary: true);
        $this->makeBundle($owner, visibility: 'private', isLibrary: true);

        $response = $this->actingAs($owner)->getJson('/users/alice');

        $response->assertOk();
        // Own-profile — every library asset (public + private).
        $response->assertJsonPath('data.exercise_count', 2);
        $response->assertJsonPath('data.exercise_bundle_count', 2);
        // Non-library rows stay excluded.
        $this->assertSame(0, $response->json('data.workout_count'));
        $this->assertSame(0, $response->json('data.program_count'));
    }

    public function test_asset_counts_exclude_private_for_other_authenticated_viewer(): void
    {
        $owner = User::factory()->create(['username' => 'alice']);
        $viewer = User::factory()->create(['username' => 'bob']);

        $this->makeExercise($owner, visibility: 'public', isLibrary: true);
        $this->makeExercise($owner, visibility: 'private', isLibrary: true);

        $response = $this->actingAs($viewer)->getJson('/users/alice');

        $response->assertOk();
        // Authenticated but not owner — public library only.
        $response->assertJsonPath('data.exercise_count', 1);
    }

    public function test_asset_counts_are_zero_when_user_has_no_assets(): void
    {
        User::factory()->create(['username' => 'bob']);

        $response = $this->getJson('/users/bob');

        $response->assertOk();
        $response->assertJsonPath('data.exercise_count', 0);
        $response->assertJsonPath('data.exercise_bundle_count', 0);
        $response->assertJsonPath('data.workout_count', 0);
        $response->assertJsonPath('data.program_count', 0);
    }
}
