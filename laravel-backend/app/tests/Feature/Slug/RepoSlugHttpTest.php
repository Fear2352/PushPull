<?php

namespace Tests\Feature\Slug;

use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Str;
use Tests\Concerns\CreatesAssets;
use Tests\TestCase;

/**
 * HTTP-level feature tests for the R2 repo-slug rework: slug-on-
 * create, collision rejection, reserved-word rejection, rename + 301
 * redirect via `repo_slug_history`, fork-with-name-override.
 *
 * Runs against the real routes through the HTTP kernel so it pins
 * the contract end-to-end: FormRequest validation, route binding,
 * controller, service, and the route `->missing()` redirect handler.
 *
 * Most tests target the Exercise surface because the slug code path
 * is shared across all four repo types (the same Slugger + HasSlug
 * trait + FormRequest trait) — we sample the other repo types where
 * the behaviour diverges (e.g. bundle create contract requires
 * `commit_name`/`exercises`).
 */
class RepoSlugHttpTest extends TestCase
{
    use RefreshDatabase, CreatesAssets;

    private User $alice;

    protected function setUp(): void
    {
        parent::setUp();
        $this->seedLookups();
        $this->alice = User::factory()->create(['username' => 'alice']);
    }

    private function withIdempotencyKey(): self
    {
        return $this->withHeaders(['Idempotency-Key' => (string) Str::uuid()]);
    }

    // ── Create: slug assigned + returned on the resource ──────────────────

    public function test_create_exercise_assigns_slug_from_name(): void
    {
        $response = $this->actingAs($this->alice)
            ->withIdempotencyKey()
            ->postJson($this->repoCollectionUrl($this->alice, 'exercise'), [
                'name' => 'Bench Press',
                'description' => 'Compound chest exercise.',
                'visibility_type_id' => $this->visibilityId('public'),
            ]);

        $response->assertStatus(201);
        $response->assertJsonPath('data.name', 'Bench Press');
        $response->assertJsonPath('data.slug', 'bench-press');
        $this->assertDatabaseHas('exercises', [
            'name' => 'Bench Press',
            'slug' => 'bench-press',
            'created_by' => $this->alice->id,
        ]);
    }

    // ── Create: reserved word rejection ───────────────────────────────────

    public function test_create_exercise_rejects_reserved_word(): void
    {
        $response = $this->actingAs($this->alice)
            ->withIdempotencyKey()
            ->postJson($this->repoCollectionUrl($this->alice, 'exercise'), [
                'name' => 'New',
                'description' => 'Should be rejected.',
                'visibility_type_id' => $this->visibilityId('public'),
            ]);

        $response->assertStatus(422);
        $response->assertJsonValidationErrors(['name']);
        // Inline error message mentions the reserved keyword so the
        // user understands the constraint.
        $this->assertStringContainsString(
            'reserved system keyword',
            $response->json('errors.name.0') ?? ''
        );
    }

    public function test_create_exercise_rejects_each_reserved_word(): void
    {
        $reserved = ['new', 'edit', 'delete', 'commits', 'merge', 'squash',
                     'fork', 'star', 'export', 'muscles'];
        foreach ($reserved as $word) {
            $response = $this->actingAs($this->alice)
                ->withIdempotencyKey()
                ->postJson($this->repoCollectionUrl($this->alice, 'exercise'), [
                    'name' => $word,
                    'description' => 'Should be rejected.',
                    'visibility_type_id' => $this->visibilityId('public'),
                ]);
            $response->assertStatus(422, "Expected 422 for reserved word '{$word}'");
            $response->assertJsonValidationErrors(['name']);
        }
    }

    // ── Create: empty-after-normalisation rejection ───────────────────────

    public function test_create_exercise_rejects_all_emoji_name(): void
    {
        $response = $this->actingAs($this->alice)
            ->withIdempotencyKey()
            ->postJson($this->repoCollectionUrl($this->alice, 'exercise'), [
                'name' => '🔥💪',
                'description' => 'Emoji-only name.',
                'visibility_type_id' => $this->visibilityId('public'),
            ]);

        $response->assertStatus(422);
        $response->assertJsonValidationErrors(['name']);
        $this->assertStringContainsString(
            'no characters that can be used in a URL',
            $response->json('errors.name.0') ?? ''
        );
    }

    // ── Create: collision with own existing repo ──────────────────────────

    public function test_create_exercise_rejects_slug_collision_with_own_repo(): void
    {
        $this->makeExercise($this->alice, 'public', true, 'Bench Press');

        $response = $this->actingAs($this->alice)
            ->withIdempotencyKey()
            ->postJson($this->repoCollectionUrl($this->alice, 'exercise'), [
                'name' => 'Bench Press',
                'description' => 'Duplicate — should be rejected.',
                'visibility_type_id' => $this->visibilityId('public'),
            ]);

        $response->assertStatus(422);
        $response->assertJsonValidationErrors(['name']);
        $this->assertStringContainsString(
            "already have an exercise named 'Bench Press'",
            $response->json('errors.name.0') ?? ''
        );
    }

    public function test_create_allows_same_slug_across_different_owners(): void
    {
        $this->makeExercise($this->alice, 'public', true, 'Bench Press');

        $bob = User::factory()->create(['username' => 'bob']);
        $response = $this->actingAs($bob)
            ->withIdempotencyKey()
            ->postJson($this->repoCollectionUrl($bob, 'exercise'), [
                'name' => 'Bench Press',
                'description' => 'Different owner, same name — allowed.',
                'visibility_type_id' => $this->visibilityId('public'),
            ]);

        $response->assertStatus(201);
        $response->assertJsonPath('data.slug', 'bench-press');
    }

    public function test_create_under_non_authed_user_returns_403(): void
    {
        $bob = User::factory()->create(['username' => 'bob']);

        $response = $this->actingAs($this->alice)
            ->withIdempotencyKey()
            ->postJson($this->repoCollectionUrl($bob, 'exercise'), [
                'name' => 'Bench Press',
                'description' => 'Creating under Bob while authed as Alice.',
                'visibility_type_id' => $this->visibilityId('public'),
            ]);

        $response->assertStatus(403);
    }

    // ── Rename: slug regenerates, old URL 301s to new slug ────────────────

    public function test_rename_regenerates_slug_and_old_url_301s(): void
    {
        $exercise = $this->makeExercise($this->alice, 'public', true, 'Bench Press');

        // Rename via PUT /users/alice/exercises/bench-press/metadata
        $response = $this->actingAs($this->alice)->putJson(
            $this->repoUrl($exercise, '/metadata'),
            ['name' => 'Incline Bench Press']
        );

        $response->assertOk();
        $response->assertJsonPath('data.name', 'Incline Bench Press');
        $response->assertJsonPath('data.slug', 'incline-bench-press');

        // Hitting the old URL must 301-redirect to the new URL.
        // Auth-wall unification (2026-04-28): act as alice so the route
        // passes the auth gate before hitting the slug-redirect missing
        // handler.
        $stale = $this->actingAs($this->alice)->getJson('/users/alice/exercises/bench-press');
        $stale->assertStatus(301);
        $this->assertStringContainsString(
            '/users/alice/exercises/incline-bench-press',
            $stale->headers->get('Location') ?? ''
        );
    }

    public function test_rename_collision_with_another_own_repo_rejected(): void
    {
        $this->makeExercise($this->alice, 'public', true, 'Bench Press');
        $pullUp = $this->makeExercise($this->alice, 'public', true, 'Pull Up');

        // Try to rename "Pull Up" to "Bench Press".
        $response = $this->actingAs($this->alice)->putJson(
            $this->repoUrl($pullUp, '/metadata'),
            ['name' => 'Bench Press']
        );

        $response->assertStatus(422);
        $response->assertJsonValidationErrors(['name']);

        // The original "Pull Up" stays unchanged.
        $this->assertSame('pull-up', $pullUp->fresh()->slug);
        $this->assertSame('Pull Up', $pullUp->fresh()->name);
    }

    public function test_cosmetic_rename_does_not_write_history(): void
    {
        $exercise = $this->makeExercise($this->alice, 'public', true, 'Bench Press');

        $response = $this->actingAs($this->alice)->putJson(
            $this->repoUrl($exercise, '/metadata'),
            ['name' => '  Bench Press  '] // whitespace only
        );

        $response->assertOk();
        $this->assertSame('bench-press', $exercise->fresh()->slug);
        $this->assertDatabaseMissing('repo_slug_history', [
            'repo_id' => $exercise->id,
            'repo_type' => 'exercise',
        ]);
    }

    public function test_rename_with_subpath_preserved_on_redirect(): void
    {
        $exercise = $this->makeExercise($this->alice, 'public', true, 'Bench Press');
        $exercise->update(['name' => 'Incline Bench Press']);

        // Hit a sub-route on the OLD slug — should 301 to the new slug
        // preserving the sub-path. Auth-wall unification (2026-04-28):
        // act as alice for the auth gate.
        $response = $this->actingAs($this->alice)->getJson('/users/alice/exercises/bench-press/muscles');
        $response->assertStatus(301);
        $this->assertStringContainsString(
            '/users/alice/exercises/incline-bench-press/muscles',
            $response->headers->get('Location') ?? ''
        );
    }

    // ── Fork: with name override ──────────────────────────────────────────

    public function test_bob_can_fork_alices_exercise(): void
    {
        $exercise = $this->makeExercise($this->alice, 'public', true, 'Bench Press');

        $bob = User::factory()->create(['username' => 'bob']);
        $response = $this->actingAs($bob)
            ->withIdempotencyKey()
            ->postJson($this->repoUrl($exercise, '/fork'));

        $response->assertStatus(201);
        // Bob's fork has the same default name but is a separate
        // row owned by him — the slug is scoped per user.
        $response->assertJsonPath('data.name', 'Bench Press');
        $response->assertJsonPath('data.slug', 'bench-press');
        $response->assertJsonPath('data.creator.username', 'bob');
    }

    public function test_fork_with_name_override_uses_override(): void
    {
        $exercise = $this->makeExercise($this->alice, 'public', true, 'Bench Press');

        $bob = User::factory()->create(['username' => 'bob']);
        $response = $this->actingAs($bob)
            ->withIdempotencyKey()
            ->postJson($this->repoUrl($exercise, '/fork'), [
                'name' => 'My Own Bench Variation',
            ]);

        $response->assertStatus(201);
        $response->assertJsonPath('data.name', 'My Own Bench Variation');
        $response->assertJsonPath('data.slug', 'my-own-bench-variation');
    }

    public function test_fork_rejects_when_forker_already_has_same_slug(): void
    {
        // Alice creates "Bench Press" — public.
        $exercise = $this->makeExercise($this->alice, 'public', true, 'Bench Press');

        // Bob independently creates his own "Bench Press".
        $bob = User::factory()->create(['username' => 'bob']);
        $this->makeExercise($bob, 'public', true, 'Bench Press');

        // Bob tries to fork Alice's — should be rejected because
        // Bob already has a `bench-press` slug under his user.
        $response = $this->actingAs($bob)
            ->withIdempotencyKey()
            ->postJson($this->repoUrl($exercise, '/fork'));

        $response->assertStatus(422);
        $response->assertJsonValidationErrors(['name']);
    }

    public function test_fork_with_name_override_retries_successfully(): void
    {
        $exercise = $this->makeExercise($this->alice, 'public', true, 'Bench Press');
        $bob = User::factory()->create(['username' => 'bob']);
        $this->makeExercise($bob, 'public', true, 'Bench Press');

        // First attempt: collision 422 (covered above).
        // Second attempt with name override: succeeds.
        $response = $this->actingAs($bob)
            ->withIdempotencyKey()
            ->postJson($this->repoUrl($exercise, '/fork'), [
                'name' => 'Alice Bench Variation',
            ]);

        $response->assertStatus(201);
        $response->assertJsonPath('data.slug', 'alice-bench-variation');
    }

    // ── Soft-delete + re-create allowed by partial unique index ──────────

    public function test_soft_delete_frees_slug_for_new_create(): void
    {
        $original = $this->makeExercise($this->alice, 'public', true, 'Bench Press');

        // Soft-delete via the DELETE route.
        $this->actingAs($this->alice)
            ->deleteJson($this->repoUrl($original))
            ->assertNoContent();

        // Now create a new exercise with the same name — allowed by
        // the partial `UNIQUE(created_by, slug) WHERE deleted_at IS NULL` index.
        $response = $this->actingAs($this->alice)
            ->withIdempotencyKey()
            ->postJson($this->repoCollectionUrl($this->alice, 'exercise'), [
                'name' => 'Bench Press',
                'description' => 'Replacement.',
                'visibility_type_id' => $this->visibilityId('public'),
            ]);

        $response->assertStatus(201);
        $response->assertJsonPath('data.slug', 'bench-press');
    }

    // ── 404 for unresolved slug with no history ──────────────────────────

    public function test_unknown_slug_without_history_returns_404(): void
    {
        // Auth-wall unification (2026-04-28): act as alice so the request
        // reaches the slug-redirect missing handler.
        $response = $this->actingAs($this->alice)->getJson('/users/alice/exercises/never-existed');
        $response->assertStatus(404);
    }
}
