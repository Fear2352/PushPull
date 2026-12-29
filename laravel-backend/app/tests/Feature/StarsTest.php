<?php

namespace Tests\Feature;

use App\Models\Star;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Tests\Concerns\CreatesAssets;
use Tests\TestCase;

/**
 * Tests for `GET /user/starred`.
 *
 * The endpoint returns a polymorphic list of every asset the authenticated
 * user has starred (exercises, bundles, workouts, programs) — newest first,
 * with an optional `?type=` filter that accepts comma-separated morph
 * aliases (`exercise,exercise_bundle,workout,program`). Unknown types in
 * the filter are silently dropped, and an all-unknown list is equivalent to
 * no filter (returns everything).
 */
class StarsTest extends TestCase
{
    use RefreshDatabase, CreatesAssets;

    protected function setUp(): void
    {
        parent::setUp();
        $this->seedLookups();
    }

    /**
     * Helper — star an asset for a user directly via the morph relation.
     * Avoids going through the star controller for each seeded row.
     */
    private function starAs(User $user, $asset): void
    {
        $asset->stars()->create(['user_id' => $user->id]);
    }

    // ── HAPPY PATH ───────────────────────────────────────────────────────

    public function test_returns_all_starred_assets_for_current_user(): void
    {
        $alice = User::factory()->create();
        $bob = User::factory()->create();

        $exercise = $this->makeExercise($bob, 'public', true, 'Bench');
        $bundle = $this->makeBundle($bob, 'public', true, 'Push Bundle');
        $workout = $this->makeWorkout($bob, 'public', true, 'Push Day');
        $program = $this->makeProgram($bob, 'public', true, 'PPL');

        $this->starAs($alice, $exercise);
        $this->starAs($alice, $bundle);
        $this->starAs($alice, $workout);
        $this->starAs($alice, $program);

        $response = $this->actingAs($alice)->getJson('/user/starred');

        $response->assertOk();
        $response->assertJsonCount(4, 'data');

        $types = collect($response->json('data'))->pluck('type')->all();
        $this->assertContains('exercise', $types);
        $this->assertContains('exercise_bundle', $types);
        $this->assertContains('workout', $types);
        $this->assertContains('program', $types);
    }

    public function test_each_item_includes_starred_at_type_and_item(): void
    {
        $alice = User::factory()->create();
        $bob = User::factory()->create();
        $exercise = $this->makeExercise($bob, 'public', true, 'Bench');
        $this->starAs($alice, $exercise);

        $response = $this->actingAs($alice)->getJson('/user/starred');

        $response->assertOk();
        $response->assertJsonStructure([
            'data' => [
                ['starred_at', 'type', 'item' => ['id', 'name']],
            ],
            'meta' => ['current_page', 'last_page', 'per_page', 'total'],
            'links' => ['next', 'prev'],
        ]);
        $response->assertJsonPath('data.0.type', 'exercise');
        $response->assertJsonPath('data.0.item.name', 'Bench');
        // Each item should be marked as starred by the current user.
        $response->assertJsonPath('data.0.item.is_starred', true);
    }

    public function test_results_ordered_by_most_recently_starred_first(): void
    {
        $alice = User::factory()->create();
        $bob = User::factory()->create();
        $first = $this->makeExercise($bob, 'public', true, 'First Starred');
        $second = $this->makeExercise($bob, 'public', true, 'Second Starred');

        // Star first, then second — the second should appear before first.
        // User has no `stars()` relation; create the rows directly on the
        // Star model and set `created_at` explicitly to pin ordering.
        Star::create([
            'user_id' => $alice->id,
            'starrable_type' => 'exercise',
            'starrable_id' => $first->id,
        ])->forceFill(['created_at' => now()->subMinutes(5)])->save();
        Star::create([
            'user_id' => $alice->id,
            'starrable_type' => 'exercise',
            'starrable_id' => $second->id,
        ])->forceFill(['created_at' => now()])->save();

        $response = $this->actingAs($alice)->getJson('/user/starred');

        $response->assertOk();
        $response->assertJsonPath('data.0.item.name', 'Second Starred');
        $response->assertJsonPath('data.1.item.name', 'First Starred');
    }

    // ── TYPE FILTER ──────────────────────────────────────────────────────

    public function test_type_filter_returns_only_requested_type(): void
    {
        $alice = User::factory()->create();
        $bob = User::factory()->create();

        $this->starAs($alice, $this->makeExercise($bob, 'public', true, 'Bench'));
        $this->starAs($alice, $this->makeWorkout($bob, 'public', true, 'Push Day'));
        $this->starAs($alice, $this->makeProgram($bob, 'public', true, 'PPL'));

        $response = $this->actingAs($alice)->getJson('/user/starred?type=exercise');

        $response->assertOk();
        $response->assertJsonCount(1, 'data');
        $response->assertJsonPath('data.0.type', 'exercise');
    }

    public function test_type_filter_accepts_comma_separated_list(): void
    {
        $alice = User::factory()->create();
        $bob = User::factory()->create();

        $this->starAs($alice, $this->makeExercise($bob, 'public', true, 'Bench'));
        $this->starAs($alice, $this->makeWorkout($bob, 'public', true, 'Push Day'));
        $this->starAs($alice, $this->makeProgram($bob, 'public', true, 'PPL'));

        $response = $this->actingAs($alice)->getJson('/user/starred?type=exercise,workout');

        $response->assertOk();
        $response->assertJsonCount(2, 'data');
        $types = collect($response->json('data'))->pluck('type')->all();
        $this->assertContains('exercise', $types);
        $this->assertContains('workout', $types);
        $this->assertNotContains('program', $types);
    }

    public function test_type_filter_silently_ignores_unknown_types(): void
    {
        // Controller contract: unknown morph aliases are filtered out of the
        // `whereIn(starrable_type, ...)` list. If the surviving list is
        // empty, the filter is skipped entirely and ALL stars are returned.
        $alice = User::factory()->create();
        $bob = User::factory()->create();
        $this->starAs($alice, $this->makeExercise($bob, 'public', true, 'Bench'));
        $this->starAs($alice, $this->makeWorkout($bob, 'public', true, 'Push Day'));

        // Mixed: one valid, one unknown — only the valid one applies.
        $response = $this->actingAs($alice)->getJson('/user/starred?type=exercise,bogus');
        $response->assertOk();
        $response->assertJsonCount(1, 'data');
        $response->assertJsonPath('data.0.type', 'exercise');

        // All unknown: filter collapses to empty → returns everything.
        $response = $this->actingAs($alice)->getJson('/user/starred?type=bogus,nope');
        $response->assertOk();
        $response->assertJsonCount(2, 'data');
    }

    // ── SCOPE / SECURITY ─────────────────────────────────────────────────

    public function test_does_not_include_stars_from_other_users(): void
    {
        // Security regression: the index must be scoped to Auth::id(), not
        // return the entire `stars` table.
        $alice = User::factory()->create();
        $bob = User::factory()->create();
        $carol = User::factory()->create();

        $exercise = $this->makeExercise($carol, 'public', true, 'Bench');
        $this->starAs($alice, $exercise);
        $this->starAs($bob, $exercise);

        $response = $this->actingAs($alice)->getJson('/user/starred');

        $response->assertOk();
        // Alice only sees her own star, not bob's.
        $response->assertJsonCount(1, 'data');
        $response->assertJsonPath('meta.total', 1);
    }

    // ── EMPTY / PAGINATION ───────────────────────────────────────────────

    public function test_empty_list_when_user_has_no_stars(): void
    {
        $alice = User::factory()->create();

        $response = $this->actingAs($alice)->getJson('/user/starred');

        $response->assertOk();
        $response->assertJsonCount(0, 'data');
        $response->assertJsonPath('meta.total', 0);
    }

    public function test_per_page_is_silently_capped_at_100(): void
    {
        // Controller uses min($value, 100), not a 422 — matches the
        // FollowController pattern, not SearchUsersRequest.
        $alice = User::factory()->create();

        $response = $this->actingAs($alice)->getJson('/user/starred?per_page=500');

        $response->assertOk();
        $response->assertJsonPath('meta.per_page', 100);
    }

    // ── AUTH / VERIFICATION ──────────────────────────────────────────────

    public function test_unauthenticated_returns_401(): void
    {
        $this->getJson('/user/starred')->assertStatus(401);
    }

    public function test_unverified_user_returns_403(): void
    {
        // Route lives inside the `auth:sanctum + verified` group —
        // unverified users must be locked out. VerificationGateTest covers
        // the parametric sweep; this pins the individual contract.
        $alice = User::factory()->unverified()->create();

        $this->actingAs($alice)->getJson('/user/starred')->assertStatus(403);
    }
}
