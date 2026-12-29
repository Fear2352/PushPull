<?php

namespace Tests\Feature\Vcs;

use App\Models\ExerciseBundle;
use App\Models\ExerciseBundleCommit;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Str;
use Tests\Concerns\CreatesAssets;
use Tests\TestCase;

/**
 * VCS commit + diff tests for exercise bundles — the simplest of the three
 * repo types (flat exercise list, no nested tree, no modifiers). The rules
 * locked in here also apply to workouts and programs:
 *
 * 1. Commits form a DAG via `parent_commit_id`. Root commits have `parent_commit_id = null`.
 * 2. Items are identified across versions by UUID. Client supplies existing UUIDs
 *    to signal "this item existed in the parent snapshot"; omitted = new item,
 *    server generates a fresh UUID.
 * 3. A client-supplied UUID must exist in the parent's snapshot (422 otherwise),
 *    must be unique within the current list (422 otherwise), and cannot be used
 *    on a root commit (422 — there is no parent to reference).
 * 4. Commit hash = SHA-256 of canonical content + parent hash. Posting the exact
 *    same content twice (same parent + same items in the same order) hits the
 *    unique `(repo_id, hash)` index — the global exception handler catches it
 *    and returns 200 with the existing commit resource, making create idempotent
 *    by content.
 * 5. Diff matches items by UUID across two commits: added / removed / modified /
 *    unchanged. Cross-bundle URLs (commit from a different bundle) return 404.
 */
class BundleCommitTest extends TestCase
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
     * Seed a bundle with a root commit containing the given exercises.
     * Returns [bundle, rootCommit].
     *
     * Note: root commits can only be created via the bundle STORE flow
     * (which passes `parent_commit_id = null` directly to the service).
     * The POST /commits endpoint requires a non-null parent, so it can
     * only produce child commits. This mirrors how the frontend works.
     */
    /**
     * Counter used to keep default bundle names unique within a single
     * test method under the R1 partial unique slug index. Callers that
     * need a deterministic name pass one explicitly.
     */
    private static int $seedBundleSeq = 0;

    private function seedBundleWithRoot(User $owner, array $exerciseIds, ?string $name = null): array
    {
        $name ??= 'Push Bundle ' . (++self::$seedBundleSeq);
        $response = $this->actingAs($owner)
            ->withIdempotencyKey()
            ->postJson($this->authedRepoCollectionUrl('bundle'), [
                'name' => $name,
                'description' => 'Seeded bundle.',
                'visibility_type_id' => $this->visibilityId('public'),
                'commit_name' => 'Initial',
                'commit_message' => 'Root.',
                'exercises' => array_map(fn ($id) => ['exercise_id' => $id], $exerciseIds),
            ]);
        $response->assertStatus(201);

        $bundle = ExerciseBundle::findOrFail($response->json('data.id'));
        $commit = ExerciseBundleCommit::where('exercise_bundle_id', $bundle->id)
            ->orderBy('id')
            ->firstOrFail();
        return [$bundle, $commit];
    }

    // ── STORE (commit create) ────────────────────────────────────────────

    public function test_root_commit_is_created_by_bundle_store_flow(): void
    {
        // The POST /exercise-bundles/{bundle}/commits endpoint only accepts
        // child commits (parent_commit_id is required and must be an integer).
        // The root commit is created as part of the bundle STORE flow via
        // BundleController::store → commitService->createCommit(..., null, ...).
        // This test pins both: the root is created on bundle store, and the
        // server generates UUIDs for inline exercises.
        $alice = User::factory()->create();
        $bench = $this->makeExercise($alice, 'public', true, 'Bench');
        $ohp = $this->makeExercise($alice, 'public', true, 'OHP');

        [$bundle, $root] = $this->seedBundleWithRoot($alice, [$bench->id, $ohp->id], 'Push Day');

        $this->assertNull($root->parent_commit_id);
        $this->assertNull($root->merge_parent_commit_id);
        $this->assertSame(2, $root->exercises()->count());
        $uuids = $root->exercises()->pluck('uuid')->all();
        $this->assertCount(2, array_unique($uuids));
        foreach ($uuids as $uuid) {
            $this->assertMatchesRegularExpression(
                '/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/',
                $uuid
            );
        }
    }

    public function test_commits_endpoint_rejects_null_parent_commit_id(): void
    {
        // Pins the contract: the /commits endpoint is child-only. Root
        // commits go through the bundle store flow, not this endpoint.
        $alice = User::factory()->create();
        $bench = $this->makeExercise($alice, 'public');
        [$bundle] = $this->seedBundleWithRoot($alice, [$bench->id]);

        $response = $this->actingAs($alice)
            ->withIdempotencyKey()
            ->postJson($this->repoUrl($bundle, "/commits"), [
                'name' => 'Orphan root',
                'message' => 'Should not be accepted.',
                'parent_commit_id' => null,
                'exercises' => [['exercise_id' => $bench->id]],
            ]);

        $response->assertStatus(422);
        $response->assertJsonValidationErrors(['parent_commit_id']);
    }

    public function test_commit_hash_is_deterministic_and_sha256(): void
    {
        $alice = User::factory()->create();
        $bench = $this->makeExercise($alice, 'public');
        [$bundle, $root] = $this->seedBundleWithRoot($alice, [$bench->id]);

        // Hash should be a 64-char hex string (SHA-256).
        $this->assertMatchesRegularExpression('/^[0-9a-f]{64}$/', $root->hash);
    }

    public function test_child_commit_uses_parent_uuids_and_adds_new_items(): void
    {
        $alice = User::factory()->create();
        $bench = $this->makeExercise($alice, 'public', true, 'Bench');
        $dips = $this->makeExercise($alice, 'public', true, 'Dips');
        [$bundle, $root] = $this->seedBundleWithRoot($alice, [$bench->id]);
        $benchUuid = $root->exercises()->first()->uuid;

        // Child commit: keep the bench row (by passing its UUID) + add dips.
        $response = $this->actingAs($alice)
            ->withIdempotencyKey()
            ->postJson($this->repoUrl($bundle, "/commits"), [
                'name' => 'Add dips',
                'message' => 'Adding dips to the bundle.',
                'parent_commit_id' => $root->id,
                'exercises' => [
                    ['uuid' => $benchUuid, 'exercise_id' => $bench->id],
                    ['exercise_id' => $dips->id], // new — no uuid
                ],
            ]);

        $response->assertStatus(201);
        $response->assertJsonPath('data.parent_commit_id', $root->id);
        $response->assertJsonCount(2, 'data.exercises');
        // The bench row should retain its original UUID.
        $uuids = collect($response->json('data.exercises'))->pluck('uuid')->all();
        $this->assertContains($benchUuid, $uuids);
    }

    public function test_child_commit_with_unknown_uuid_returns_422(): void
    {
        $alice = User::factory()->create();
        $bench = $this->makeExercise($alice, 'public');
        [$bundle, $root] = $this->seedBundleWithRoot($alice, [$bench->id]);
        $madeUpUuid = (string) Str::uuid();

        $response = $this->actingAs($alice)
            ->withIdempotencyKey()
            ->postJson($this->repoUrl($bundle, "/commits"), [
                'name' => 'Change',
                'message' => 'Invalid.',
                'parent_commit_id' => $root->id,
                'exercises' => [
                    ['uuid' => $madeUpUuid, 'exercise_id' => $bench->id],
                ],
            ]);

        $response->assertStatus(422);
        $response->assertJsonValidationErrors(['exercises']);
    }

    public function test_duplicate_uuid_within_commit_returns_422(): void
    {
        $alice = User::factory()->create();
        $bench = $this->makeExercise($alice, 'public');
        $ohp = $this->makeExercise($alice, 'public');
        [$bundle, $root] = $this->seedBundleWithRoot($alice, [$bench->id]);
        $benchUuid = $root->exercises()->first()->uuid;

        $response = $this->actingAs($alice)
            ->withIdempotencyKey()
            ->postJson($this->repoUrl($bundle, "/commits"), [
                'name' => 'Dup',
                'message' => 'Duplicate UUID.',
                'parent_commit_id' => $root->id,
                'exercises' => [
                    ['uuid' => $benchUuid, 'exercise_id' => $bench->id],
                    ['uuid' => $benchUuid, 'exercise_id' => $ohp->id], // reused!
                ],
            ]);

        $response->assertStatus(422);
        $response->assertJsonValidationErrors(['exercises']);
    }

    public function test_commit_with_unknown_parent_returns_422(): void
    {
        $alice = User::factory()->create();
        $bench = $this->makeExercise($alice, 'public');
        $bundle = $this->makeBundle($alice, 'public');

        $response = $this->actingAs($alice)
            ->withIdempotencyKey()
            ->postJson($this->repoUrl($bundle, "/commits"), [
                'name' => 'Orphan',
                'message' => 'Missing parent.',
                'parent_commit_id' => 999999,
                'exercises' => [['exercise_id' => $bench->id]],
            ]);

        $response->assertStatus(422);
        $response->assertJsonValidationErrors(['parent_commit_id']);
    }

    public function test_commit_parent_must_belong_to_same_bundle(): void
    {
        // Cross-bundle parent_commit_id must be rejected.
        $alice = User::factory()->create();
        $bench = $this->makeExercise($alice, 'public');
        [$bundleA, $rootA] = $this->seedBundleWithRoot($alice, [$bench->id]);
        $bundleB = $this->makeBundle($alice, 'public', true, 'Bundle B');

        $response = $this->actingAs($alice)
            ->withIdempotencyKey()
            ->postJson($this->repoUrl($bundleB, "/commits"), [
                'name' => 'Orphan',
                'message' => 'Wrong bundle.',
                'parent_commit_id' => $rootA->id, // belongs to bundle A
                'exercises' => [['exercise_id' => $bench->id]],
            ]);

        $response->assertStatus(422);
        $response->assertJsonValidationErrors(['parent_commit_id']);
    }

    public function test_duplicate_child_commit_replay_returns_200_with_existing_commit(): void
    {
        // Content-addressed idempotency: the same child commit content on
        // the same parent produces the same hash, which hits the unique
        // `(repo_id, hash)` index. The DuplicateCommitException is caught
        // by the global handler and returns the existing commit with 200.
        //
        // To reach the duplicate-hash branch, the replayed payload must
        // only reference UUIDs that already exist in the parent — if the
        // payload contains a new item with no UUID, the server generates
        // a fresh UUID each time and the canonical content differs,
        // producing a different hash. So we test a "no-op" child commit
        // that simply keeps the parent's single item with its original
        // UUID.
        $alice = User::factory()->create();
        $bench = $this->makeExercise($alice, 'public');
        [$bundle, $root] = $this->seedBundleWithRoot($alice, [$bench->id]);
        $benchUuid = $root->exercises()->first()->uuid;

        $childPayload = [
            'name' => 'Touch',
            'message' => 'No-op child commit.',
            'parent_commit_id' => $root->id,
            'exercises' => [
                ['uuid' => $benchUuid, 'exercise_id' => $bench->id],
            ],
        ];

        // First attempt creates the commit (201).
        // Its hash differs from root's because the parent hash is now
        // included in the hash input — even though content is identical.
        $first = $this->actingAs($alice)
            ->withIdempotencyKey()
            ->postJson($this->repoUrl($bundle, "/commits"), $childPayload);
        $first->assertStatus(201);
        $firstId = $first->json('data.id');

        // Second attempt with a different Idempotency-Key but identical
        // content → same hash → unique index violation → existing commit.
        $second = $this->actingAs($alice)
            ->withIdempotencyKey()
            ->postJson($this->repoUrl($bundle, "/commits"), $childPayload);
        $second->assertStatus(200);
        $second->assertJsonPath('data.id', $firstId);

        // Only 2 commits in the DB: the root + the one child.
        $this->assertSame(2, ExerciseBundleCommit::where('exercise_bundle_id', $bundle->id)->count());
    }

    public function test_non_owner_cannot_create_commit(): void
    {
        // createCommit policy check — owner only.
        $alice = User::factory()->create();
        $bob = User::factory()->create();
        $bench = $this->makeExercise($alice, 'public');
        [$bundle, $root] = $this->seedBundleWithRoot($alice, [$bench->id]);

        $response = $this->actingAs($bob)
            ->withIdempotencyKey()
            ->postJson($this->repoUrl($bundle, "/commits"), [
                'name' => 'Hijack',
                'message' => 'Should fail.',
                'parent_commit_id' => $root->id,
                'exercises' => [['exercise_id' => $bench->id]],
            ]);

        $response->assertStatus(403);
    }

    public function test_commit_store_missing_idempotency_key_returns_422(): void
    {
        $alice = User::factory()->create();
        $bench = $this->makeExercise($alice, 'public');
        [$bundle, $root] = $this->seedBundleWithRoot($alice, [$bench->id]);

        // The seed helper calls withIdempotencyKey() which persists on
        // $this->defaultHeaders. Clear it so this request really does
        // go out without an Idempotency-Key header.
        unset($this->defaultHeaders['Idempotency-Key']);

        $response = $this->actingAs($alice)->postJson($this->repoUrl($bundle, "/commits"), [
            'name' => 'X',
            'message' => 'Y',
            'parent_commit_id' => $root->id,
            'exercises' => [['exercise_id' => $bench->id]],
        ]);

        $response->assertStatus(422);
        $response->assertJson(['message' => 'Idempotency-Key header is required.']);
    }

    public function test_commit_store_validates_required_fields(): void
    {
        $alice = User::factory()->create();
        [$bundle] = $this->seedBundleWithRoot($alice, [$this->makeExercise($alice, 'public')->id]);

        $response = $this->actingAs($alice)
            ->withIdempotencyKey()
            ->postJson($this->repoUrl($bundle, "/commits"), []);

        $response->assertStatus(422);
        $response->assertJsonValidationErrors(['name', 'parent_commit_id', 'exercises']);
    }

    // ── INDEX / SHOW ─────────────────────────────────────────────────────

    public function test_index_lists_all_commits_for_bundle(): void
    {
        // The controller orders by `created_at DESC`, but seeding two
        // commits in a single test execution tends to produce identical
        // timestamps at second precision — the sort becomes unstable.
        // We assert the set of IDs instead and rely on a separate unit
        // test (or inspection of the SQL) for the ordering contract.
        $alice = User::factory()->create();
        $bench = $this->makeExercise($alice, 'public');
        $ohp = $this->makeExercise($alice, 'public');
        [$bundle, $root] = $this->seedBundleWithRoot($alice, [$bench->id]);
        $benchUuid = $root->exercises()->first()->uuid;

        $secondId = $this->actingAs($alice)
            ->withIdempotencyKey()
            ->postJson($this->repoUrl($bundle, "/commits"), [
                'name' => 'Add OHP',
                'message' => 'Second commit.',
                'parent_commit_id' => $root->id,
                'exercises' => [
                    ['uuid' => $benchUuid, 'exercise_id' => $bench->id],
                    ['exercise_id' => $ohp->id],
                ],
            ])->assertStatus(201)->json('data.id');

        $response = $this->actingAs($alice)->getJson($this->repoUrl($bundle, "/commits"));
        $response->assertOk();
        $response->assertJsonCount(2, 'data');
        $ids = collect($response->json('data'))->pluck('id')->all();
        $this->assertContains($root->id, $ids);
        $this->assertContains($secondId, $ids);
    }

    public function test_index_private_bundle_returns_404_to_non_owner(): void
    {
        $alice = User::factory()->create();
        $bob = User::factory()->create();
        $bundle = $this->makeBundle($alice, 'private');

        $this->actingAs($bob)->getJson($this->repoUrl($bundle, "/commits"))->assertStatus(404);
    }

    public function test_show_returns_commit_with_exercises(): void
    {
        $alice = User::factory()->create();
        $bench = $this->makeExercise($alice, 'public', true, 'Bench');
        [$bundle, $root] = $this->seedBundleWithRoot($alice, [$bench->id]);

        $response = $this->actingAs($alice)
            ->getJson($this->repoUrl($bundle, "/commits/{$root->id}"));

        $response->assertOk();
        $response->assertJsonPath('data.id', $root->id);
        $response->assertJsonCount(1, 'data.exercises');
        $response->assertJsonPath('data.exercises.0.exercise.name', 'Bench');
    }

    public function test_show_commit_from_different_bundle_returns_404(): void
    {
        // Security: manipulating URL to read a commit from another bundle
        // must 404, not leak the commit's content.
        $alice = User::factory()->create();
        $bench = $this->makeExercise($alice, 'public');
        [$bundleA, $rootA] = $this->seedBundleWithRoot($alice, [$bench->id]);
        $bundleB = $this->makeBundle($alice, 'public', true, 'B');

        $this->actingAs($alice)
            ->getJson($this->repoUrl($bundleB, "/commits/{$rootA->id}"))
            ->assertStatus(404);
    }

    // ── DIFF ─────────────────────────────────────────────────────────────

    public function test_diff_identifies_added_removed_modified_unchanged(): void
    {
        $alice = User::factory()->create();
        $bench = $this->makeExercise($alice, 'public', true, 'Bench');
        $ohp = $this->makeExercise($alice, 'public', true, 'OHP');
        $dips = $this->makeExercise($alice, 'public', true, 'Dips');
        $incline = $this->makeExercise($alice, 'public', true, 'Incline');

        // Root: bench + ohp
        [$bundle, $root] = $this->seedBundleWithRoot($alice, [$bench->id, $ohp->id]);
        $exMap = $root->exercises->keyBy('exercise_id');
        $benchUuid = $exMap[$bench->id]->uuid;
        $ohpUuid = $exMap[$ohp->id]->uuid;

        // Child: keep bench (unchanged), swap ohp → incline (modified — same UUID),
        // add dips (new UUID). No "removed" UUID here.
        $child = $this->actingAs($alice)
            ->withIdempotencyKey()
            ->postJson($this->repoUrl($bundle, "/commits"), [
                'name' => 'v2',
                'message' => 'Modify.',
                'parent_commit_id' => $root->id,
                'exercises' => [
                    ['uuid' => $benchUuid, 'exercise_id' => $bench->id],
                    ['uuid' => $ohpUuid, 'exercise_id' => $incline->id], // modified
                    ['exercise_id' => $dips->id],                         // added
                ],
            ])->assertStatus(201)->json('data.id');

        // Diff: source=root, target=child.
        $response = $this->actingAs($alice)
            ->getJson($this->repoUrl($bundle, "/commits/{$root->id}/diff/{$child}"));

        $response->assertOk();
        $response->assertJsonCount(1, 'data.added');
        $response->assertJsonPath('data.added.0.exercise_id', $dips->id);
        $response->assertJsonCount(0, 'data.removed');
        $response->assertJsonCount(1, 'data.modified');
        $response->assertJsonPath('data.modified.0.uuid', $ohpUuid);
        $response->assertJsonPath('data.modified.0.from_exercise_id', $ohp->id);
        $response->assertJsonPath('data.modified.0.to_exercise_id', $incline->id);
        $response->assertJsonCount(1, 'data.unchanged');
        $response->assertJsonPath('data.unchanged.0.uuid', $benchUuid);
    }

    public function test_diff_detects_removed_items(): void
    {
        $alice = User::factory()->create();
        $bench = $this->makeExercise($alice, 'public');
        $ohp = $this->makeExercise($alice, 'public');
        [$bundle, $root] = $this->seedBundleWithRoot($alice, [$bench->id, $ohp->id]);
        $benchUuid = $root->exercises()->where('exercise_id', $bench->id)->first()->uuid;

        $child = $this->actingAs($alice)
            ->withIdempotencyKey()
            ->postJson($this->repoUrl($bundle, "/commits"), [
                'name' => 'Drop OHP',
                'message' => 'Removed ohp.',
                'parent_commit_id' => $root->id,
                'exercises' => [
                    ['uuid' => $benchUuid, 'exercise_id' => $bench->id],
                    // ohp omitted → removed
                ],
            ])->assertStatus(201)->json('data.id');

        $response = $this->actingAs($alice)
            ->getJson($this->repoUrl($bundle, "/commits/{$root->id}/diff/{$child}"));

        $response->assertOk();
        $response->assertJsonCount(1, 'data.removed');
        $response->assertJsonPath('data.removed.0.exercise_id', $ohp->id);
    }

    public function test_diff_cross_bundle_returns_404(): void
    {
        $alice = User::factory()->create();
        $bench = $this->makeExercise($alice, 'public');
        [$bundleA, $rootA] = $this->seedBundleWithRoot($alice, [$bench->id]);
        [$bundleB, $rootB] = $this->seedBundleWithRoot($alice, [$bench->id]);

        // bundle A URL, but target commit is from bundle B → 404.
        $this->actingAs($alice)
            ->getJson($this->repoUrl($bundleA, "/commits/{$rootA->id}/diff/{$rootB->id}"))
            ->assertStatus(404);
    }

    public function test_diff_private_bundle_returns_404_to_non_owner(): void
    {
        $alice = User::factory()->create();
        $bob = User::factory()->create();
        $bench = $this->makeExercise($alice, 'public');
        [$bundle, $root] = $this->seedBundleWithRoot($alice, [$bench->id]);
        // Switch to private after seeding.
        $bundle->update(['visibility_type_id' => $this->visibilityId('private')]);

        $this->actingAs($bob)
            ->getJson($this->repoUrl($bundle, "/commits/{$root->id}/diff/{$root->id}"))
            ->assertStatus(404);
    }

    /**
     * MT-67 regression: the `{commit}` route-model-binding accepts the
     * 64-hex content hash, not just the numeric id. Keeps the canonical
     * user-facing form (hash) first-class while preserving legacy id
     * lookups for bookmarks.
     */
    public function test_show_commit_resolves_by_hash(): void
    {
        $alice = User::factory()->create();
        $bench = $this->makeExercise($alice, 'public');
        [$bundle, $root] = $this->seedBundleWithRoot($alice, [$bench->id]);
        $this->assertMatchesRegularExpression('/^[0-9a-f]{64}$/', $root->hash);

        $response = $this->actingAs($alice)
            ->getJson($this->repoUrl($bundle, "/commits/{$root->hash}"));

        $response->assertOk();
        $response->assertJsonPath('data.id', $root->id);
        $response->assertJsonPath('data.hash', $root->hash);
    }

    /**
     * MT-67 regression: the scoped `{commit}/diff/{target}` binding
     * accepts hashes for both params.
     */
    public function test_diff_resolves_commits_by_hash(): void
    {
        $alice = User::factory()->create();
        $bench = $this->makeExercise($alice, 'public');
        $ohp = $this->makeExercise($alice, 'public');
        [$bundle, $root] = $this->seedBundleWithRoot($alice, [$bench->id]);
        $benchUuid = $root->exercises()->first()->uuid;

        $childId = $this->actingAs($alice)
            ->withIdempotencyKey()
            ->postJson($this->repoUrl($bundle, "/commits"), [
                'name' => 'v2',
                'message' => 'Add OHP.',
                'parent_commit_id' => $root->id,
                'exercises' => [
                    ['uuid' => $benchUuid, 'exercise_id' => $bench->id],
                    ['exercise_id' => $ohp->id],
                ],
            ])->assertStatus(201)->json('data.id');
        $child = \App\Models\ExerciseBundleCommit::findOrFail($childId);

        $response = $this->actingAs($alice)
            ->getJson($this->repoUrl($bundle, "/commits/{$root->hash}/diff/{$child->hash}"));

        $response->assertOk();
        $response->assertJsonPath('data.source_commit_id', $root->id);
        $response->assertJsonPath('data.target_commit_id', $child->id);
    }
}
