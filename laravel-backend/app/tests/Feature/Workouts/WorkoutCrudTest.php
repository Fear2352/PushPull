<?php

namespace Tests\Feature\Workouts;

use App\Models\BlockType;
use App\Models\Exercise;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Str;
use Tests\Concerns\CreatesAssets;
use Tests\TestCase;

/**
 * Surface-level tests for workout CRUD: index, store, show, update metadata,
 * destroy, visibility enforcement.
 *
 * Store requires a non-empty initial block tree (Option 3 rule — see
 * StoreWorkoutRequest: blocks required|array|min:1). Block-tree semantics
 * beyond "at least one block with one exercise" are covered by the VCS
 * engine tests in tests/Feature/Vcs/WorkoutCommitTest.php.
 */
class WorkoutCrudTest extends TestCase
{
    use RefreshDatabase, CreatesAssets;

    protected function setUp(): void
    {
        parent::setUp();
        $this->seedLookups();
    }

    private function withIdempotencyKey(): static
    {
        return $this->withHeaders(['Idempotency-Key' => (string) Str::uuid()]);
    }

    /** Minimal block tree with one straight_set block containing one exercise. */
    private function minimalBlockTree(Exercise $exercise): array
    {
        $blockTypeId = BlockType::where('name', 'straight_set')->firstOrFail()->id;
        return [[
            'block_type_id' => $blockTypeId,
            'order_index' => 0,
            'sets' => 3,
            'rest_after_round_seconds' => 90,
            'exercises' => [[
                'exercise_id' => $exercise->id,
                'order_index' => 0,
                'target_rep_range_min' => 8,
                'target_rep_range_max' => 12,
            ]],
        ]];
    }

    // Own-library index coverage was retired alongside `GET /workouts`
    // on 2026-04-24 — `tests/Feature/UserLibrary/UserLibraryIndexTest.php`
    // covers it.

    public function test_authenticated_user_can_create_workout(): void
    {
        // Repo creation requires non-empty initial content per the
        // Option 3 rule (StoreWorkoutRequest: blocks required|min:1).
        $alice = User::factory()->create();
        $bench = $this->makeExercise($alice, 'public', true, 'Bench');

        $response = $this->actingAs($alice)
            ->withIdempotencyKey()
            ->postJson($this->authedRepoCollectionUrl('workout'), [
                'name' => 'Push Day',
                'description' => 'Chest, shoulders, triceps.',
                'visibility_type_id' => $this->visibilityId('public'),
                'commit_name' => 'Initial',
                'commit_message' => 'First version.',
                'blocks' => $this->minimalBlockTree($bench),
            ]);

        $response->assertStatus(201);
        $response->assertJsonPath('data.name', 'Push Day');
        $response->assertJsonPath('data.creator.username', $alice->username);
    }

    public function test_create_validates_required_fields(): void
    {
        $alice = User::factory()->create();

        $response = $this->actingAs($alice)
            ->withIdempotencyKey()
            ->postJson($this->authedRepoCollectionUrl('workout'), []);

        $response->assertStatus(422);
        $response->assertJsonValidationErrors([
            'name', 'visibility_type_id', 'commit_name', 'blocks',
        ]);
    }

    public function test_create_missing_idempotency_key_returns_422(): void
    {
        $alice = User::factory()->create();
        $bench = $this->makeExercise($alice, 'public');

        $response = $this->actingAs($alice)->postJson($this->authedRepoCollectionUrl('workout'), [
            'name' => 'X',
            'description' => 'Y',
            'visibility_type_id' => $this->visibilityId('public'),
            'commit_name' => 'A',
            'commit_message' => 'B',
            'blocks' => $this->minimalBlockTree($bench),
        ]);

        $response->assertStatus(422);
        $response->assertJson(['message' => 'Idempotency-Key header is required.']);
    }

    // ── INITIAL CONTENT REQUIRED (Option 3 regression) ────────────────────

    public function test_create_rejects_missing_blocks_key(): void
    {
        // Workouts cannot be created empty — the store endpoint matches
        // the /commits endpoint contract.
        $alice = User::factory()->create();

        $response = $this->actingAs($alice)
            ->withIdempotencyKey()
            ->postJson($this->authedRepoCollectionUrl('workout'), [
                'name' => 'Empty',
                'description' => 'Empty workout.',
                'visibility_type_id' => $this->visibilityId('public'),
                'commit_name' => 'Initial',
                'commit_message' => 'Root.',
                // blocks key entirely omitted
            ]);

        $response->assertStatus(422);
        $response->assertJsonValidationErrors(['blocks']);
        $this->assertDatabaseMissing('workouts', ['name' => 'Empty']);
    }

    public function test_create_rejects_empty_blocks_array(): void
    {
        $alice = User::factory()->create();

        $response = $this->actingAs($alice)
            ->withIdempotencyKey()
            ->postJson($this->authedRepoCollectionUrl('workout'), [
                'name' => 'Empty Array',
                'description' => 'Empty workout.',
                'visibility_type_id' => $this->visibilityId('public'),
                'commit_name' => 'Initial',
                'commit_message' => 'Root.',
                'blocks' => [],
            ]);

        $response->assertStatus(422);
        $response->assertJsonValidationErrors(['blocks']);
        $this->assertDatabaseMissing('workouts', ['name' => 'Empty Array']);
    }

    public function test_show_returns_public_workout_to_any_authenticated_user(): void
    {
        $alice = User::factory()->create();
        $workout = $this->makeWorkout($alice, 'public');

        $bob = User::factory()->create();
        $this->actingAs($bob)->getJson($this->repoUrl($workout))->assertOk();

        $this->actingAs($alice)->getJson($this->repoUrl($workout))->assertOk();
    }

    public function test_show_unauthenticated_returns_401(): void
    {
        $alice = User::factory()->create();
        $workout = $this->makeWorkout($alice, 'public');

        // Auth-wall unification (2026-04-28): anonymous traffic now hits the
        // auth gate before the visibility policy gets a say.
        $this->getJson($this->repoUrl($workout))->assertStatus(401);
    }

    public function test_show_returns_404_for_private_workout_to_non_creator(): void
    {
        $alice = User::factory()->create();
        $bob = User::factory()->create();
        $workout = $this->makeWorkout($alice, 'private');

        $this->actingAs($bob)->getJson($this->repoUrl($workout))->assertStatus(404);
    }

    public function test_show_returns_private_workout_to_creator(): void
    {
        $alice = User::factory()->create();
        $workout = $this->makeWorkout($alice, 'private');

        $this->actingAs($alice)->getJson($this->repoUrl($workout))->assertOk();
    }

    public function test_owner_can_update_workout_description(): void
    {
        $alice = User::factory()->create();
        $workout = $this->makeWorkout($alice, 'public');

        $response = $this->actingAs($alice)->putJson($this->repoUrl($workout), [
            'description' => 'Updated desc.',
        ]);

        $response->assertOk();
        $response->assertJsonPath('data.description', 'Updated desc.');
    }

    public function test_owner_can_update_workout_metadata(): void
    {
        $alice = User::factory()->create();
        $workout = $this->makeWorkout($alice, 'public');

        $response = $this->actingAs($alice)->putJson($this->repoUrl($workout, '/metadata'), [
            'name' => 'Updated',
            'visibility_type_id' => $this->visibilityId('private'),
        ]);

        $response->assertOk();
        $response->assertJsonPath('data.name', 'Updated');
        $response->assertJsonPath('data.visibility', 'private');
    }

    public function test_update_description_rejects_metadata_fields(): void
    {
        $alice = User::factory()->create();
        $workout = $this->makeWorkout($alice, 'public');

        $response = $this->actingAs($alice)->putJson($this->repoUrl($workout), [
            'name' => 'Updated',
            'visibility_type_id' => $this->visibilityId('private'),
        ]);

        $response->assertStatus(422);
        $response->assertJsonValidationErrors(['name', 'visibility_type_id']);
    }

    public function test_update_metadata_rejects_description_field(): void
    {
        $alice = User::factory()->create();
        $workout = $this->makeWorkout($alice, 'public');

        $response = $this->actingAs($alice)->putJson($this->repoUrl($workout, '/metadata'), [
            'description' => 'Should be rejected.',
        ]);

        $response->assertStatus(422);
        $response->assertJsonValidationErrors(['description']);
    }

    public function test_non_owner_cannot_update_workout(): void
    {
        $alice = User::factory()->create();
        $bob = User::factory()->create();
        $workout = $this->makeWorkout($alice, 'public');

        $response = $this->actingAs($bob)->putJson($this->repoUrl($workout), [
            'description' => 'Hijacked',
        ]);

        $response->assertStatus(403);
    }

    public function test_owner_can_delete_workout(): void
    {
        $alice = User::factory()->create();
        $workout = $this->makeWorkout($alice, 'public');

        $response = $this->actingAs($alice)->deleteJson($this->repoUrl($workout));

        $response->assertNoContent();
        $this->assertSoftDeleted('workouts', ['id' => $workout->id]);
    }

    public function test_non_owner_cannot_delete_workout(): void
    {
        $alice = User::factory()->create();
        $bob = User::factory()->create();
        $workout = $this->makeWorkout($alice, 'public');

        $response = $this->actingAs($bob)->deleteJson($this->repoUrl($workout));

        $response->assertStatus(403);
    }

    public function test_delete_private_workout_returns_404_for_non_creator(): void
    {
        $alice = User::factory()->create();
        $bob = User::factory()->create();
        $workout = $this->makeWorkout($alice, 'private');

        $response = $this->actingAs($bob)->deleteJson($this->repoUrl($workout));

        $response->assertStatus(404);
    }
}
