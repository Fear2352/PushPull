<?php

namespace Tests\Feature\Exercises;

use App\Models\Exercise;
use App\Models\Muscle;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Str;
use Tests\Concerns\CreatesAssets;
use Tests\TestCase;

/**
 * Tests for exercise CRUD: index, store, show, update, destroy.
 *
 * Visibility enforcement is critical here — the route audit notes that
 * private exercises return 404 (not 403) to non-creators to avoid leaking
 * which IDs exist. Each test verifies the contract.
 */
class ExerciseCrudTest extends TestCase
{
    use RefreshDatabase, CreatesAssets;

    protected function setUp(): void
    {
        parent::setUp();
        $this->seedLookups();
    }

    /**
     * POST /exercises is wrapped by `EnsureIdempotency` middleware which
     * requires an `Idempotency-Key` header. Tests that exercise the create
     * route call this helper to attach a fresh UUID per request.
     */
    private function withIdempotencyKey(): static
    {
        return $this->withHeaders(['Idempotency-Key' => (string) Str::uuid()]);
    }

    // Own-library index coverage (visibility narrowing, default
    // in_library=true, search, auth 401) was retired alongside
    // `GET /exercises` on 2026-04-24 — the unified `/library`
    // endpoint now handles it. See `tests/Feature/UserLibrary/
    // UserLibraryIndexTest.php` for the replacement coverage.

    // ── STORE ────────────────────────────────────────────────────────────

    public function test_authenticated_user_can_create_exercise(): void
    {
        $alice = User::factory()->create();

        $response = $this->actingAs($alice)
            ->withIdempotencyKey()
            ->postJson($this->authedRepoCollectionUrl('exercise'), [
                'name' => 'Bench Press',
                'description' => 'Compound chest exercise.',
                'visibility_type_id' => $this->visibilityId('public'),
            ]);

        $response->assertStatus(201);
        $response->assertJsonPath('data.name', 'Bench Press');
        $response->assertJsonPath('data.creator.username', $alice->username);
        $this->assertDatabaseHas('exercises', [
            'name' => 'Bench Press',
            'created_by' => $alice->id,
        ]);
    }

    public function test_create_with_inline_muscles(): void
    {
        $alice = User::factory()->create();
        $chest = $this->muscleForGroup('Chest');
        $primary = \App\Models\Category::where('name', 'primary')->firstOrFail();

        $response = $this->actingAs($alice)
            ->withIdempotencyKey()
            ->postJson($this->authedRepoCollectionUrl('exercise'), [
                'name' => 'Bench Press',
                'description' => 'Chest compound.',
                'visibility_type_id' => $this->visibilityId('public'),
                'muscles' => [
                    ['muscle_id' => $chest->id, 'category_id' => $primary->id],
                ],
            ]);

        $response->assertStatus(201);
        $response->assertJsonPath('data.muscles.0.muscle_name', 'Upper chest');
        $response->assertJsonPath('data.muscles.0.muscle_group_name', 'Chest');
        $response->assertJsonPath('data.muscles.0.category_name', 'primary');
    }

    public function test_create_validates_required_fields(): void
    {
        $alice = User::factory()->create();

        $response = $this->actingAs($alice)
            ->withIdempotencyKey()
            ->postJson($this->authedRepoCollectionUrl('exercise'), []);

        $response->assertStatus(422);
        $response->assertJsonValidationErrors(['name', 'visibility_type_id']);
    }

    /**
     * MT-52 regression: description is OPTIONAL — omitting it succeeds.
     */
    public function test_create_accepts_missing_description(): void
    {
        $alice = User::factory()->create();

        $response = $this->actingAs($alice)
            ->withIdempotencyKey()
            ->postJson($this->authedRepoCollectionUrl('exercise'), [
                'name' => 'Push-up',
                'visibility_type_id' => $this->visibilityId('public'),
            ]);

        $response->assertStatus(201);
        $response->assertJsonPath('data.description', null);
    }

    public function test_create_rejects_invalid_visibility_id(): void
    {
        $alice = User::factory()->create();

        $response = $this->actingAs($alice)
            ->withIdempotencyKey()
            ->postJson($this->authedRepoCollectionUrl('exercise'), [
                'name' => 'X',
                'description' => 'Y',
                'visibility_type_id' => 999999,
            ]);

        $response->assertStatus(422);
        $response->assertJsonValidationErrors(['visibility_type_id']);
    }

    public function test_create_missing_idempotency_key_returns_422(): void
    {
        // The EnsureIdempotency middleware requires the header on all
        // non-idempotent POSTs. This test pins the contract.
        $alice = User::factory()->create();

        $response = $this->actingAs($alice)->postJson($this->authedRepoCollectionUrl('exercise'), [
            'name' => 'X',
            'description' => 'Y',
            'visibility_type_id' => $this->visibilityId('public'),
        ]);

        $response->assertStatus(422);
        $response->assertJson(['message' => 'Idempotency-Key header is required.']);
    }

    public function test_create_unauthenticated_returns_401(): void
    {
        $alice = User::factory()->create();

        $response = $this->withIdempotencyKey()->postJson($this->repoCollectionUrl($alice, 'exercise'), [
            'name' => 'X',
            'description' => 'Y',
            'visibility_type_id' => $this->visibilityId('public'),
        ]);

        $response->assertStatus(401);
    }

    // ── SHOW ─────────────────────────────────────────────────────────────

    public function test_show_returns_public_exercise_to_any_authenticated_user(): void
    {
        $alice = User::factory()->create();
        $exercise = $this->makeExercise($alice, 'public');

        $bob = User::factory()->create();
        $this->actingAs($bob)->getJson($this->repoUrl($exercise))->assertOk();

        $this->actingAs($alice)->getJson($this->repoUrl($exercise))->assertOk();
    }

    public function test_show_returns_unlisted_exercise_to_any_authenticated_user_with_id(): void
    {
        $alice = User::factory()->create();
        $exercise = $this->makeExercise($alice, 'unlisted');

        $bob = User::factory()->create();
        $this->actingAs($bob)->getJson($this->repoUrl($exercise))->assertOk();
    }

    public function test_show_unauthenticated_returns_401(): void
    {
        $alice = User::factory()->create();
        $exercise = $this->makeExercise($alice, 'public');

        // Auth-wall unification (2026-04-28): the route is auth:sanctum-gated,
        // so anonymous traffic now hits the auth gate before the visibility
        // policy gets a say. Same response regardless of visibility.
        $this->getJson($this->repoUrl($exercise))->assertStatus(401);
    }

    public function test_show_returns_404_for_private_exercise_to_non_creator(): void
    {
        $alice = User::factory()->create();
        $bob = User::factory()->create();
        $exercise = $this->makeExercise($alice, 'private');

        $this->actingAs($bob)->getJson($this->repoUrl($exercise))->assertStatus(404);
    }

    public function test_show_returns_private_exercise_to_creator(): void
    {
        $alice = User::factory()->create();
        $exercise = $this->makeExercise($alice, 'private');

        $this->actingAs($alice)->getJson($this->repoUrl($exercise))->assertOk();
    }

    public function test_show_returns_404_for_unknown_id(): void
    {
        $this->getJson('/exercises/999999')->assertStatus(404);
    }

    // ── UPDATE ───────────────────────────────────────────────────────────

    public function test_creator_can_update_exercise_description(): void
    {
        $alice = User::factory()->create();
        $exercise = $this->makeExercise($alice, 'public', true, 'Bench Press');

        $response = $this->actingAs($alice)->putJson($this->repoUrl($exercise), [
            'description' => 'Updated description.',
        ]);

        $response->assertOk();
        $response->assertJsonPath('data.description', 'Updated description.');
    }

    public function test_creator_can_update_exercise_metadata(): void
    {
        $alice = User::factory()->create();
        $exercise = $this->makeExercise($alice, 'public', true, 'Bench Press');

        $response = $this->actingAs($alice)->putJson($this->repoUrl($exercise, '/metadata'), [
            'name' => 'Incline Bench Press',
            'visibility_type_id' => $this->visibilityId('private'),
        ]);

        $response->assertOk();
        $response->assertJsonPath('data.name', 'Incline Bench Press');
        $response->assertJsonPath('data.visibility', 'private');
    }

    public function test_exercise_update_description_rejects_metadata_fields(): void
    {
        $alice = User::factory()->create();
        $exercise = $this->makeExercise($alice, 'public');

        $response = $this->actingAs($alice)->putJson($this->repoUrl($exercise), [
            'name' => 'Updated',
            'visibility_type_id' => $this->visibilityId('private'),
        ]);

        $response->assertStatus(422);
        $response->assertJsonValidationErrors(['name', 'visibility_type_id']);
    }

    public function test_exercise_update_metadata_rejects_description_field(): void
    {
        $alice = User::factory()->create();
        $exercise = $this->makeExercise($alice, 'public');

        $response = $this->actingAs($alice)->putJson($this->repoUrl($exercise, '/metadata'), [
            'description' => 'Should be rejected.',
        ]);

        $response->assertStatus(422);
        $response->assertJsonValidationErrors(['description']);
    }

    public function test_non_creator_cannot_update_exercise(): void
    {
        $alice = User::factory()->create();
        $bob = User::factory()->create();
        $exercise = $this->makeExercise($alice, 'public');

        $response = $this->actingAs($bob)->putJson($this->repoUrl($exercise), [
            'description' => 'Hijacked',
        ]);

        // 403 because the exercise is visible (public) but not owned.
        $response->assertStatus(403);
    }

    public function test_non_creator_cannot_update_exercise_metadata(): void
    {
        $alice = User::factory()->create();
        $bob = User::factory()->create();
        $exercise = $this->makeExercise($alice, 'public');

        $response = $this->actingAs($bob)->putJson($this->repoUrl($exercise, '/metadata'), [
            'name' => 'Hijacked',
        ]);

        $response->assertStatus(403);
    }

    public function test_update_private_exercise_returns_404_for_non_creator(): void
    {
        $alice = User::factory()->create();
        $bob = User::factory()->create();
        $exercise = $this->makeExercise($alice, 'private');

        $response = $this->actingAs($bob)->putJson($this->repoUrl($exercise), [
            'description' => 'Hijacked',
        ]);

        // 404 (not 403) — visibility check fires first to avoid leaking existence.
        $response->assertStatus(404);
    }

    // ── DESTROY ──────────────────────────────────────────────────────────

    public function test_creator_can_delete_own_exercise(): void
    {
        $alice = User::factory()->create();
        $exercise = $this->makeExercise($alice, 'public');

        $response = $this->actingAs($alice)->deleteJson($this->repoUrl($exercise));

        $response->assertNoContent();
        $this->assertSoftDeleted('exercises', ['id' => $exercise->id]);
    }

    public function test_non_creator_cannot_delete_exercise(): void
    {
        $alice = User::factory()->create();
        $bob = User::factory()->create();
        $exercise = $this->makeExercise($alice, 'public');

        $response = $this->actingAs($bob)->deleteJson($this->repoUrl($exercise));

        $response->assertStatus(403);
        $this->assertDatabaseHas('exercises', ['id' => $exercise->id, 'deleted_at' => null]);
    }

    public function test_delete_private_exercise_returns_404_for_non_creator(): void
    {
        $alice = User::factory()->create();
        $bob = User::factory()->create();
        $exercise = $this->makeExercise($alice, 'private');

        $response = $this->actingAs($bob)->deleteJson($this->repoUrl($exercise));

        $response->assertStatus(404);
    }
}
