<?php

namespace Tests\Feature\Bundles;

use App\Models\ExerciseBundle;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Str;
use Tests\Concerns\CreatesAssets;
use Tests\TestCase;

/**
 * Surface-level tests for exercise bundle CRUD: index, store (with initial
 * commit), show, update metadata, destroy, visibility enforcement.
 *
 * NOT covered: commits, diff, merge, squash — those are VCS-engine
 * territory and deserve a dedicated test pass.
 */
class BundleCrudTest extends TestCase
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

    // Own-library index coverage was retired alongside
    // `GET /exercise-bundles` on 2026-04-24 —
    // `tests/Feature/UserLibrary/UserLibraryIndexTest.php` covers it.

    // ── STORE ────────────────────────────────────────────────────────────

    public function test_authenticated_user_can_create_bundle_with_initial_commit(): void
    {
        // Repo creation requires non-empty initial content per the
        // Option 3 rule (StoreExerciseBundleRequest: exercises required|min:1).
        $alice = User::factory()->create();
        $bench = $this->makeExercise($alice, 'public', true, 'Bench');

        $response = $this->actingAs($alice)
            ->withIdempotencyKey()
            ->postJson($this->authedRepoCollectionUrl('bundle'), [
                'name' => 'Push Day Bundle',
                'description' => 'Bench, OHP, dips.',
                'visibility_type_id' => $this->visibilityId('public'),
                'commit_name' => 'Initial commit',
                'commit_message' => 'First version.',
                'exercises' => [['exercise_id' => $bench->id]],
            ]);

        $response->assertStatus(201);
        $response->assertJsonPath('data.name', 'Push Day Bundle');
        $response->assertJsonPath('data.creator.username', $alice->username);
        $this->assertDatabaseHas('exercise_bundles', [
            'name' => 'Push Day Bundle',
            'created_by' => $alice->id,
        ]);
    }

    public function test_create_bundle_with_initial_exercises(): void
    {
        $alice = User::factory()->create();
        $exercise1 = $this->makeExercise($alice, 'public', true, 'Bench');
        $exercise2 = $this->makeExercise($alice, 'public', true, 'OHP');

        $response = $this->actingAs($alice)
            ->withIdempotencyKey()
            ->postJson($this->authedRepoCollectionUrl('bundle'), [
                'name' => 'Push Bundle',
                'description' => 'Push day',
                'visibility_type_id' => $this->visibilityId('public'),
                'commit_name' => 'Initial',
                'commit_message' => 'First.',
                'exercises' => [
                    ['exercise_id' => $exercise1->id],
                    ['exercise_id' => $exercise2->id],
                ],
            ]);

        $response->assertStatus(201);
        $bundleId = $response->json('data.id');
        $this->assertDatabaseHas('exercise_bundles', ['id' => $bundleId]);
    }

    public function test_create_validates_required_fields(): void
    {
        $alice = User::factory()->create();

        $response = $this->actingAs($alice)
            ->withIdempotencyKey()
            ->postJson($this->authedRepoCollectionUrl('bundle'), []);

        $response->assertStatus(422);
        $response->assertJsonValidationErrors([
            'name',
            'visibility_type_id',
            'commit_name',
            'exercises',
        ]);
    }

    /**
     * MT-52 regression: description + commit_message are OPTIONAL.
     */
    public function test_create_accepts_empty_description_and_message(): void
    {
        $alice = User::factory()->create();
        $bench = $this->makeExercise($alice, 'public');

        $response = $this->actingAs($alice)
            ->withIdempotencyKey()
            ->postJson($this->authedRepoCollectionUrl('bundle'), [
                'name' => 'Empty bundle',
                'visibility_type_id' => $this->visibilityId('public'),
                'commit_name' => 'Initial',
                'exercises' => [['exercise_id' => $bench->id]],
            ]);

        $response->assertStatus(201);
        $response->assertJsonPath('data.description', null);
    }

    public function test_create_missing_idempotency_key_returns_422(): void
    {
        $alice = User::factory()->create();
        $bench = $this->makeExercise($alice, 'public');

        $response = $this->actingAs($alice)->postJson($this->authedRepoCollectionUrl('bundle'), [
            'name' => 'X',
            'description' => 'Y',
            'visibility_type_id' => $this->visibilityId('public'),
            'commit_name' => 'A',
            'commit_message' => 'B',
            'exercises' => [['exercise_id' => $bench->id]],
        ]);

        $response->assertStatus(422);
        $response->assertJson(['message' => 'Idempotency-Key header is required.']);
    }

    // ── INITIAL CONTENT REQUIRED (Option 3 regression) ────────────────────

    public function test_create_rejects_missing_exercises_key(): void
    {
        // Empty repos are not allowed — the store endpoint agrees with
        // the /commits endpoint that content is required. Omitting the
        // exercises key entirely fails the `required` rule.
        $alice = User::factory()->create();

        $response = $this->actingAs($alice)
            ->withIdempotencyKey()
            ->postJson($this->authedRepoCollectionUrl('bundle'), [
                'name' => 'Empty',
                'description' => 'Empty bundle.',
                'visibility_type_id' => $this->visibilityId('public'),
                'commit_name' => 'Initial',
                'commit_message' => 'Root.',
                // exercises key entirely omitted
            ]);

        $response->assertStatus(422);
        $response->assertJsonValidationErrors(['exercises']);
        $this->assertDatabaseMissing('exercise_bundles', ['name' => 'Empty']);
    }

    public function test_create_rejects_empty_exercises_array(): void
    {
        // Fails the `min:1` rule — the bundle cannot be created with
        // zero items even if the client sends the key as an empty array.
        $alice = User::factory()->create();

        $response = $this->actingAs($alice)
            ->withIdempotencyKey()
            ->postJson($this->authedRepoCollectionUrl('bundle'), [
                'name' => 'Empty Array',
                'description' => 'Empty bundle.',
                'visibility_type_id' => $this->visibilityId('public'),
                'commit_name' => 'Initial',
                'commit_message' => 'Root.',
                'exercises' => [],
            ]);

        $response->assertStatus(422);
        $response->assertJsonValidationErrors(['exercises']);
        $this->assertDatabaseMissing('exercise_bundles', ['name' => 'Empty Array']);
    }

    public function test_create_unauthenticated_returns_401(): void
    {
        $alice = User::factory()->create();
        $bench = $this->makeExercise($alice, 'public');

        $response = $this->withIdempotencyKey()->postJson($this->repoCollectionUrl($alice, 'bundle'), [
            'name' => 'X',
            'description' => 'Y',
            'visibility_type_id' => $this->visibilityId('public'),
            'commit_name' => 'A',
            'commit_message' => 'B',
            'exercises' => [['exercise_id' => $bench->id]],
        ]);

        $response->assertStatus(401);
    }

    // ── SHOW ─────────────────────────────────────────────────────────────

    public function test_show_returns_public_bundle_to_any_authenticated_user(): void
    {
        $alice = User::factory()->create();
        $bundle = $this->makeBundle($alice, 'public');

        $bob = User::factory()->create();
        $this->actingAs($bob)->getJson($this->repoUrl($bundle))->assertOk();

        $this->actingAs($alice)->getJson($this->repoUrl($bundle))->assertOk();
    }

    public function test_show_returns_unlisted_bundle_to_any_authenticated_user(): void
    {
        $alice = User::factory()->create();
        $bundle = $this->makeBundle($alice, 'unlisted');

        $bob = User::factory()->create();
        $this->actingAs($bob)->getJson($this->repoUrl($bundle))->assertOk();
    }

    public function test_show_unauthenticated_returns_401(): void
    {
        $alice = User::factory()->create();
        $bundle = $this->makeBundle($alice, 'public');

        // Auth-wall unification (2026-04-28): anonymous traffic now hits the
        // auth gate before the visibility policy gets a say.
        $this->getJson($this->repoUrl($bundle))->assertStatus(401);
    }

    public function test_show_returns_404_for_private_bundle_to_non_creator(): void
    {
        $alice = User::factory()->create();
        $bob = User::factory()->create();
        $bundle = $this->makeBundle($alice, 'private');

        $this->actingAs($bob)->getJson($this->repoUrl($bundle))->assertStatus(404);
    }

    public function test_show_returns_private_bundle_to_creator(): void
    {
        $alice = User::factory()->create();
        $bundle = $this->makeBundle($alice, 'private');

        $this->actingAs($alice)->getJson($this->repoUrl($bundle))->assertOk();
    }

    // ── UPDATE ───────────────────────────────────────────────────────────

    public function test_owner_can_update_bundle_description(): void
    {
        $alice = User::factory()->create();
        $bundle = $this->makeBundle($alice, 'public');

        $response = $this->actingAs($alice)->putJson(
            $this->repoUrl($bundle),
            ['description' => 'Updated description.']
        );

        $response->assertOk();
        $response->assertJsonPath('data.description', 'Updated description.');
    }

    public function test_owner_can_update_bundle_metadata(): void
    {
        $alice = User::factory()->create();
        $bundle = $this->makeBundle($alice, 'public');

        $response = $this->actingAs($alice)->putJson(
            $this->repoUrl($bundle, '/metadata'),
            [
                'name' => 'Updated Bundle Name',
                'visibility_type_id' => $this->visibilityId('private'),
            ]
        );

        $response->assertOk();
        $response->assertJsonPath('data.name', 'Updated Bundle Name');
        $response->assertJsonPath('data.visibility', 'private');
    }

    public function test_bundle_update_description_rejects_metadata_fields(): void
    {
        $alice = User::factory()->create();
        $bundle = $this->makeBundle($alice, 'public');

        $response = $this->actingAs($alice)->putJson(
            $this->repoUrl($bundle),
            [
                'name' => 'Updated',
                'visibility_type_id' => $this->visibilityId('private'),
            ]
        );

        $response->assertStatus(422);
        $response->assertJsonValidationErrors(['name', 'visibility_type_id']);
    }

    public function test_bundle_update_metadata_rejects_description_field(): void
    {
        $alice = User::factory()->create();
        $bundle = $this->makeBundle($alice, 'public');

        $response = $this->actingAs($alice)->putJson(
            $this->repoUrl($bundle, '/metadata'),
            ['description' => 'Should be rejected.']
        );

        $response->assertStatus(422);
        $response->assertJsonValidationErrors(['description']);
    }

    public function test_non_owner_cannot_update_bundle(): void
    {
        $alice = User::factory()->create();
        $bob = User::factory()->create();
        $bundle = $this->makeBundle($alice, 'public');

        $response = $this->actingAs($bob)->putJson(
            $this->repoUrl($bundle),
            ['description' => 'Hijacked']
        );

        $response->assertStatus(403);
    }

    // ── DESTROY ──────────────────────────────────────────────────────────

    public function test_owner_can_delete_bundle(): void
    {
        $alice = User::factory()->create();
        $bundle = $this->makeBundle($alice, 'public');

        $response = $this->actingAs($alice)->deleteJson($this->repoUrl($bundle));

        $response->assertNoContent();
        $this->assertSoftDeleted('exercise_bundles', ['id' => $bundle->id]);
    }

    public function test_non_owner_cannot_delete_bundle(): void
    {
        $alice = User::factory()->create();
        $bob = User::factory()->create();
        $bundle = $this->makeBundle($alice, 'public');

        $response = $this->actingAs($bob)->deleteJson($this->repoUrl($bundle));

        $response->assertStatus(403);
        $this->assertDatabaseHas('exercise_bundles', ['id' => $bundle->id, 'deleted_at' => null]);
    }

    public function test_delete_private_bundle_returns_404_for_non_creator(): void
    {
        $alice = User::factory()->create();
        $bob = User::factory()->create();
        $bundle = $this->makeBundle($alice, 'private');

        $response = $this->actingAs($bob)->deleteJson($this->repoUrl($bundle));

        $response->assertStatus(404);
    }
}
