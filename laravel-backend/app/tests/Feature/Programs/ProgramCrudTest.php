<?php

namespace Tests\Feature\Programs;

use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Str;
use Tests\Concerns\CreatesAssets;
use Tests\TestCase;

/**
 * Surface-level tests for program CRUD: index, store, show, update metadata,
 * destroy, visibility enforcement.
 *
 * Store requires a non-empty initial day list (Option 3 rule — see
 * StoreProgramRequest: days required|array|min:1). Day-tree semantics
 * (modifier JSON, UUID protocol, merge behavior) are covered by the VCS
 * engine tests in tests/Feature/Vcs/ProgramCommitTest.php.
 */
class ProgramCrudTest extends TestCase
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

    /**
     * Minimal day list with one rest day. Used by tests that need a valid
     * initial content payload but don't care about the content shape.
     *
     * A rest day requires no workout_commit_id references, so this is the
     * simplest possible payload that satisfies the `days: required|min:1`
     * rule without having to seed a whole workout + commit chain.
     */
    private function minimalDayList(): array
    {
        return [[
            'day_index' => 0,
            'is_rest_day' => true,
            'items' => [],
        ]];
    }

    // Own-library index coverage was retired alongside `GET /programs`
    // on 2026-04-24 — `tests/Feature/UserLibrary/UserLibraryIndexTest.php`
    // covers it.

    public function test_authenticated_user_can_create_program(): void
    {
        // Repo creation requires non-empty initial content per the
        // Option 3 rule (StoreProgramRequest: days required|min:1).
        $alice = User::factory()->create();

        $response = $this->actingAs($alice)
            ->withIdempotencyKey()
            ->postJson($this->authedRepoCollectionUrl('program'), [
                'name' => 'PPL Split',
                'description' => 'Push, pull, legs.',
                'visibility_type_id' => $this->visibilityId('public'),
                'commit_name' => 'Initial',
                'commit_message' => 'First version.',
                'days' => $this->minimalDayList(),
            ]);

        $response->assertStatus(201);
        $response->assertJsonPath('data.name', 'PPL Split');
        $response->assertJsonPath('data.creator.username', $alice->username);
    }

    public function test_create_validates_required_fields(): void
    {
        $alice = User::factory()->create();

        $response = $this->actingAs($alice)
            ->withIdempotencyKey()
            ->postJson($this->authedRepoCollectionUrl('program'), []);

        $response->assertStatus(422);
        $response->assertJsonValidationErrors([
            'name', 'visibility_type_id', 'commit_name', 'days',
        ]);
    }

    public function test_create_missing_idempotency_key_returns_422(): void
    {
        $alice = User::factory()->create();

        $response = $this->actingAs($alice)->postJson($this->authedRepoCollectionUrl('program'), [
            'name' => 'X',
            'description' => 'Y',
            'visibility_type_id' => $this->visibilityId('public'),
            'commit_name' => 'A',
            'commit_message' => 'B',
            'days' => $this->minimalDayList(),
        ]);

        $response->assertStatus(422);
        $response->assertJson(['message' => 'Idempotency-Key header is required.']);
    }

    // ── INITIAL CONTENT REQUIRED (Option 3 regression) ────────────────────

    public function test_create_rejects_missing_days_key(): void
    {
        // Programs cannot be created empty — the store endpoint matches
        // the /commits endpoint contract.
        $alice = User::factory()->create();

        $response = $this->actingAs($alice)
            ->withIdempotencyKey()
            ->postJson($this->authedRepoCollectionUrl('program'), [
                'name' => 'Empty',
                'description' => 'Empty program.',
                'visibility_type_id' => $this->visibilityId('public'),
                'commit_name' => 'Initial',
                'commit_message' => 'Root.',
                // days key entirely omitted
            ]);

        $response->assertStatus(422);
        $response->assertJsonValidationErrors(['days']);
        $this->assertDatabaseMissing('programs', ['name' => 'Empty']);
    }

    public function test_create_rejects_empty_days_array(): void
    {
        $alice = User::factory()->create();

        $response = $this->actingAs($alice)
            ->withIdempotencyKey()
            ->postJson($this->authedRepoCollectionUrl('program'), [
                'name' => 'Empty Array',
                'description' => 'Empty program.',
                'visibility_type_id' => $this->visibilityId('public'),
                'commit_name' => 'Initial',
                'commit_message' => 'Root.',
                'days' => [],
            ]);

        $response->assertStatus(422);
        $response->assertJsonValidationErrors(['days']);
        $this->assertDatabaseMissing('programs', ['name' => 'Empty Array']);
    }

    public function test_show_returns_public_program_to_any_authenticated_user(): void
    {
        $alice = User::factory()->create();
        $program = $this->makeProgram($alice, 'public');

        $bob = User::factory()->create();
        $this->actingAs($bob)->getJson($this->repoUrl($program))->assertOk();

        $this->actingAs($alice)->getJson($this->repoUrl($program))->assertOk();
    }

    public function test_show_unauthenticated_returns_401(): void
    {
        $alice = User::factory()->create();
        $program = $this->makeProgram($alice, 'public');

        // Auth-wall unification (2026-04-28): anonymous traffic now hits the
        // auth gate before the visibility policy gets a say.
        $this->getJson($this->repoUrl($program))->assertStatus(401);
    }

    public function test_show_returns_404_for_private_program_to_non_creator(): void
    {
        $alice = User::factory()->create();
        $bob = User::factory()->create();
        $program = $this->makeProgram($alice, 'private');

        $this->actingAs($bob)->getJson($this->repoUrl($program))->assertStatus(404);
    }

    public function test_show_returns_private_program_to_creator(): void
    {
        $alice = User::factory()->create();
        $program = $this->makeProgram($alice, 'private');

        $this->actingAs($alice)->getJson($this->repoUrl($program))->assertOk();
    }

    public function test_owner_can_update_program_description(): void
    {
        $alice = User::factory()->create();
        $program = $this->makeProgram($alice, 'public');

        $response = $this->actingAs($alice)->putJson($this->repoUrl($program), [
            'description' => 'Updated desc.',
        ]);

        $response->assertOk();
        $response->assertJsonPath('data.description', 'Updated desc.');
    }

    public function test_owner_can_update_program_metadata(): void
    {
        $alice = User::factory()->create();
        $program = $this->makeProgram($alice, 'public');

        $response = $this->actingAs($alice)->putJson($this->repoUrl($program, '/metadata'), [
            'name' => 'Updated',
            'visibility_type_id' => $this->visibilityId('private'),
        ]);

        $response->assertOk();
        $response->assertJsonPath('data.name', 'Updated');
        $response->assertJsonPath('data.visibility', 'private');
    }

    public function test_program_update_description_rejects_metadata_fields(): void
    {
        $alice = User::factory()->create();
        $program = $this->makeProgram($alice, 'public');

        $response = $this->actingAs($alice)->putJson($this->repoUrl($program), [
            'name' => 'Updated',
            'visibility_type_id' => $this->visibilityId('private'),
        ]);

        $response->assertStatus(422);
        $response->assertJsonValidationErrors(['name', 'visibility_type_id']);
    }

    public function test_program_update_metadata_rejects_description_field(): void
    {
        $alice = User::factory()->create();
        $program = $this->makeProgram($alice, 'public');

        $response = $this->actingAs($alice)->putJson($this->repoUrl($program, '/metadata'), [
            'description' => 'Should be rejected.',
        ]);

        $response->assertStatus(422);
        $response->assertJsonValidationErrors(['description']);
    }

    public function test_non_owner_cannot_update_program(): void
    {
        $alice = User::factory()->create();
        $bob = User::factory()->create();
        $program = $this->makeProgram($alice, 'public');

        $response = $this->actingAs($bob)->putJson($this->repoUrl($program), [
            'description' => 'Hijacked',
        ]);

        $response->assertStatus(403);
    }

    public function test_owner_can_delete_program(): void
    {
        $alice = User::factory()->create();
        $program = $this->makeProgram($alice, 'public');

        $response = $this->actingAs($alice)->deleteJson($this->repoUrl($program));

        $response->assertNoContent();
        $this->assertSoftDeleted('programs', ['id' => $program->id]);
    }

    public function test_non_owner_cannot_delete_program(): void
    {
        $alice = User::factory()->create();
        $bob = User::factory()->create();
        $program = $this->makeProgram($alice, 'public');

        $response = $this->actingAs($bob)->deleteJson($this->repoUrl($program));

        $response->assertStatus(403);
    }

    public function test_delete_private_program_returns_404_for_non_creator(): void
    {
        $alice = User::factory()->create();
        $bob = User::factory()->create();
        $program = $this->makeProgram($alice, 'private');

        $response = $this->actingAs($bob)->deleteJson($this->repoUrl($program));

        $response->assertStatus(404);
    }
}
