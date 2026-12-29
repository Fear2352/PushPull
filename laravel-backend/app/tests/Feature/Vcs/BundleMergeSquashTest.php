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
 * Merge + squash tests for exercise bundles.
 *
 * Merge semantics:
 * - Fast-forward: target is an ancestor of source → return source directly (200).
 * - Normal merge: builds a merge commit with two parents (parent_commit_id = target,
 *   merge_parent_commit_id = source) using three-way merge against the common ancestor.
 * - Squash merge (`squash: true`): creates a normal commit (one parent = target) with
 *   the auto-merged content. The source commit is NOT referenced.
 * - Conflicts (same UUID modified to different values, or removed-and-modified):
 *   return 409 with a conflict payload including target/source/base versions.
 *   Client then POSTs resolved content to /merge/resolve to build the merge commit.
 *
 * Squash range semantics:
 * - Owner only (delete policy).
 * - Linear chain between from and to (no merge commits in range).
 * - At least 2 commits (from → to) — 2-commit squashes are allowed (matches Git semantics).
 * - No other commits branching off any intermediate (would lose history).
 * - Intermediates are soft-deleted, to.parent_commit_id is repointed to from.
 */
class BundleMergeSquashTest extends TestCase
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

    /** Create a bundle + root commit with the given exercises. */
    private function seedBundle(User $owner, array $exerciseIds, string $name = 'Bundle'): array
    {
        $response = $this->actingAs($owner)
            ->withIdempotencyKey()
            ->postJson($this->authedRepoCollectionUrl('bundle'), [
                'name' => $name,
                'description' => 'Seeded.',
                'visibility_type_id' => $this->visibilityId('public'),
                'commit_name' => 'Initial',
                'commit_message' => 'Root.',
                'exercises' => array_map(fn ($id) => ['exercise_id' => $id], $exerciseIds),
            ]);
        $response->assertStatus(201);
        $bundle = ExerciseBundle::findOrFail($response->json('data.id'));
        $root = ExerciseBundleCommit::where('exercise_bundle_id', $bundle->id)->firstOrFail();
        return [$bundle, $root];
    }

    /** Post a child commit on $parent. Returns the fetched child commit model. */
    private function commit(User $user, ExerciseBundle $bundle, ExerciseBundleCommit $parent, array $exercises, string $name = 'Commit', string $message = 'Commit.'): ExerciseBundleCommit
    {
        $response = $this->actingAs($user)
            ->withIdempotencyKey()
            ->postJson($this->repoUrl($bundle, "/commits"), [
                'name' => $name,
                'message' => $message,
                'parent_commit_id' => $parent->id,
                'exercises' => $exercises,
            ]);
        $response->assertStatus(201);
        return ExerciseBundleCommit::findOrFail($response->json('data.id'));
    }

    // ── FAST-FORWARD ─────────────────────────────────────────────────────

    public function test_fast_forward_merge_returns_source_with_200(): void
    {
        // root → child. Target = root, source = child → target is an ancestor
        // of source → fast-forward: return source (child) with 200, no new commit.
        $alice = User::factory()->create();
        $bench = $this->makeExercise($alice, 'public');
        $ohp = $this->makeExercise($alice, 'public');
        [$bundle, $root] = $this->seedBundle($alice, [$bench->id]);
        $benchUuid = $root->exercises()->first()->uuid;
        $child = $this->commit($alice, $bundle, $root, [
            ['uuid' => $benchUuid, 'exercise_id' => $bench->id],
            ['exercise_id' => $ohp->id],
        ]);

        $response = $this->actingAs($alice)
            ->withIdempotencyKey()
            ->postJson($this->repoUrl($bundle, "/merge"), [
                'target_commit_id' => $root->id,
                'source_commit_id' => $child->id,
            ]);

        $response->assertStatus(200);
        $response->assertJsonPath('data.id', $child->id);
        // No new commit created.
        $this->assertSame(2, ExerciseBundleCommit::where('exercise_bundle_id', $bundle->id)->count());
    }

    // ── THREE-WAY AUTO-MERGE ─────────────────────────────────────────────

    public function test_auto_merge_non_conflicting_changes(): void
    {
        // root (bench) → A (bench + ohp), B (bench + dips). Merge A ← B.
        // Base = root (bench only).
        // Target A: added ohp (new UUID in A only).
        // Source B: added dips (new UUID in B only).
        // No UUID collisions → auto-merge: { bench, ohp, dips }.
        $alice = User::factory()->create();
        $bench = $this->makeExercise($alice, 'public');
        $ohp = $this->makeExercise($alice, 'public');
        $dips = $this->makeExercise($alice, 'public');
        [$bundle, $root] = $this->seedBundle($alice, [$bench->id]);
        $benchUuid = $root->exercises()->first()->uuid;

        $commitA = $this->commit($alice, $bundle, $root, [
            ['uuid' => $benchUuid, 'exercise_id' => $bench->id],
            ['exercise_id' => $ohp->id],
        ], 'Add ohp');
        $commitB = $this->commit($alice, $bundle, $root, [
            ['uuid' => $benchUuid, 'exercise_id' => $bench->id],
            ['exercise_id' => $dips->id],
        ], 'Add dips');

        $response = $this->actingAs($alice)
            ->withIdempotencyKey()
            ->postJson($this->repoUrl($bundle, "/merge"), [
                'target_commit_id' => $commitA->id,
                'source_commit_id' => $commitB->id,
            ]);

        $response->assertStatus(201);
        $response->assertJsonPath('data.parent_commit_id', $commitA->id);
        $response->assertJsonPath('data.merge_parent_commit_id', $commitB->id);
        $response->assertJsonCount(3, 'data.exercises');
        // ExerciseBundleExerciseResource wraps as { uuid, exercise: {...} }.
        $ids = collect($response->json('data.exercises'))->pluck('exercise.id')->sort()->values()->all();
        $this->assertSame([$bench->id, $ohp->id, $dips->id], $ids);
    }

    public function test_merge_detects_conflict_on_same_uuid_with_different_values(): void
    {
        // root (bench, ohp) → A: swap ohp → incline; B: swap ohp → dips.
        // Same UUID, two different exercise_ids → CONFLICT.
        $alice = User::factory()->create();
        $bench = $this->makeExercise($alice, 'public');
        $ohp = $this->makeExercise($alice, 'public');
        $incline = $this->makeExercise($alice, 'public');
        $dips = $this->makeExercise($alice, 'public');
        [$bundle, $root] = $this->seedBundle($alice, [$bench->id, $ohp->id]);
        $rootMap = $root->exercises->keyBy('exercise_id');
        $benchUuid = $rootMap[$bench->id]->uuid;
        $ohpUuid = $rootMap[$ohp->id]->uuid;

        $commitA = $this->commit($alice, $bundle, $root, [
            ['uuid' => $benchUuid, 'exercise_id' => $bench->id],
            ['uuid' => $ohpUuid, 'exercise_id' => $incline->id],
        ], 'Swap to incline');
        $commitB = $this->commit($alice, $bundle, $root, [
            ['uuid' => $benchUuid, 'exercise_id' => $bench->id],
            ['uuid' => $ohpUuid, 'exercise_id' => $dips->id],
        ], 'Swap to dips');

        $response = $this->actingAs($alice)
            ->withIdempotencyKey()
            ->postJson($this->repoUrl($bundle, "/merge"), [
                'target_commit_id' => $commitA->id,
                'source_commit_id' => $commitB->id,
            ]);

        $response->assertStatus(409);
        $response->assertJsonStructure([
            'message',
            'conflicts' => [
                'target_commit_id',
                'source_commit_id',
                'auto_merged',
                'conflicts' => [['uuid', 'base_version', 'target_version', 'source_version']],
            ],
        ]);
        $response->assertJsonPath('conflicts.conflicts.0.uuid', $ohpUuid);
        $response->assertJsonPath('conflicts.conflicts.0.base_version.exercise_id', $ohp->id);
        $response->assertJsonPath('conflicts.conflicts.0.target_version.exercise_id', $incline->id);
        $response->assertJsonPath('conflicts.conflicts.0.source_version.exercise_id', $dips->id);
    }

    public function test_merge_conflict_on_modified_vs_removed(): void
    {
        // root (bench, ohp) → A: swap ohp → incline; B: remove ohp.
        // Modified in A, removed in B → CONFLICT.
        $alice = User::factory()->create();
        $bench = $this->makeExercise($alice, 'public');
        $ohp = $this->makeExercise($alice, 'public');
        $incline = $this->makeExercise($alice, 'public');
        [$bundle, $root] = $this->seedBundle($alice, [$bench->id, $ohp->id]);
        $rootMap = $root->exercises->keyBy('exercise_id');
        $benchUuid = $rootMap[$bench->id]->uuid;
        $ohpUuid = $rootMap[$ohp->id]->uuid;

        $commitA = $this->commit($alice, $bundle, $root, [
            ['uuid' => $benchUuid, 'exercise_id' => $bench->id],
            ['uuid' => $ohpUuid, 'exercise_id' => $incline->id],
        ], 'Swap ohp → incline');
        $commitB = $this->commit($alice, $bundle, $root, [
            ['uuid' => $benchUuid, 'exercise_id' => $bench->id],
            // ohp removed
        ], 'Remove ohp');

        $response = $this->actingAs($alice)
            ->withIdempotencyKey()
            ->postJson($this->repoUrl($bundle, "/merge"), [
                'target_commit_id' => $commitA->id,
                'source_commit_id' => $commitB->id,
            ]);

        $response->assertStatus(409);
        $response->assertJsonPath('conflicts.conflicts.0.uuid', $ohpUuid);
        // Source side removed → source_version = null in conflict payload.
        $response->assertJsonPath('conflicts.conflicts.0.source_version', null);
    }

    public function test_merge_rejects_same_target_and_source(): void
    {
        $alice = User::factory()->create();
        $bench = $this->makeExercise($alice, 'public');
        [$bundle, $root] = $this->seedBundle($alice, [$bench->id]);

        $response = $this->actingAs($alice)
            ->withIdempotencyKey()
            ->postJson($this->repoUrl($bundle, "/merge"), [
                'target_commit_id' => $root->id,
                'source_commit_id' => $root->id,
            ]);

        $response->assertStatus(422);
        $response->assertJsonValidationErrors(['source_commit_id']);
    }

    public function test_merge_commits_from_other_bundle_return_422(): void
    {
        $alice = User::factory()->create();
        $bench = $this->makeExercise($alice, 'public');
        [$bundleA, $rootA] = $this->seedBundle($alice, [$bench->id], 'Bundle A');
        [$bundleB, $rootB] = $this->seedBundle($alice, [$bench->id], 'Bundle B');

        $response = $this->actingAs($alice)
            ->withIdempotencyKey()
            ->postJson($this->repoUrl($bundleA, "/merge"), [
                'target_commit_id' => $rootA->id,
                'source_commit_id' => $rootB->id,
            ]);

        $response->assertStatus(422);
        $response->assertJsonValidationErrors(['source_commit_id']);
    }

    public function test_merge_requires_owner_role(): void
    {
        $alice = User::factory()->create();
        $bob = User::factory()->create();
        $bench = $this->makeExercise($alice, 'public');
        $ohp = $this->makeExercise($alice, 'public');
        [$bundle, $root] = $this->seedBundle($alice, [$bench->id]);
        $benchUuid = $root->exercises()->first()->uuid;
        $child = $this->commit($alice, $bundle, $root, [
            ['uuid' => $benchUuid, 'exercise_id' => $bench->id],
            ['exercise_id' => $ohp->id],
        ]);

        $response = $this->actingAs($bob)
            ->withIdempotencyKey()
            ->postJson($this->repoUrl($bundle, "/merge"), [
                'target_commit_id' => $root->id,
                'source_commit_id' => $child->id,
            ]);

        $response->assertStatus(403);
    }

    // ── SQUASH MERGE (squash: true) ──────────────────────────────────────

    public function test_squash_merge_creates_normal_commit_with_single_parent(): void
    {
        $alice = User::factory()->create();
        $bench = $this->makeExercise($alice, 'public');
        $ohp = $this->makeExercise($alice, 'public');
        $dips = $this->makeExercise($alice, 'public');
        [$bundle, $root] = $this->seedBundle($alice, [$bench->id]);
        $benchUuid = $root->exercises()->first()->uuid;
        $commitA = $this->commit($alice, $bundle, $root, [
            ['uuid' => $benchUuid, 'exercise_id' => $bench->id],
            ['exercise_id' => $ohp->id],
        ], 'Add ohp');
        $commitB = $this->commit($alice, $bundle, $root, [
            ['uuid' => $benchUuid, 'exercise_id' => $bench->id],
            ['exercise_id' => $dips->id],
        ], 'Add dips');

        $response = $this->actingAs($alice)
            ->withIdempotencyKey()
            ->postJson($this->repoUrl($bundle, "/merge"), [
                'target_commit_id' => $commitA->id,
                'source_commit_id' => $commitB->id,
                'squash' => true,
            ]);

        $response->assertStatus(201);
        // Squash merge = normal commit, parent_commit_id = target, no merge_parent.
        $response->assertJsonPath('data.parent_commit_id', $commitA->id);
        $response->assertJsonPath('data.merge_parent_commit_id', null);
        $response->assertJsonCount(3, 'data.exercises');
    }

    // ── MERGE RESOLVE ────────────────────────────────────────────────────

    public function test_merge_resolve_accepts_client_supplied_exercises_and_creates_merge_commit(): void
    {
        // Reproduce the conflict, then submit a client-chosen resolution
        // via /merge/resolve → should create a proper merge commit.
        $alice = User::factory()->create();
        $bench = $this->makeExercise($alice, 'public');
        $ohp = $this->makeExercise($alice, 'public');
        $incline = $this->makeExercise($alice, 'public');
        $dips = $this->makeExercise($alice, 'public');
        [$bundle, $root] = $this->seedBundle($alice, [$bench->id, $ohp->id]);
        $rootMap = $root->exercises->keyBy('exercise_id');
        $benchUuid = $rootMap[$bench->id]->uuid;
        $ohpUuid = $rootMap[$ohp->id]->uuid;

        $commitA = $this->commit($alice, $bundle, $root, [
            ['uuid' => $benchUuid, 'exercise_id' => $bench->id],
            ['uuid' => $ohpUuid, 'exercise_id' => $incline->id],
        ]);
        $commitB = $this->commit($alice, $bundle, $root, [
            ['uuid' => $benchUuid, 'exercise_id' => $bench->id],
            ['uuid' => $ohpUuid, 'exercise_id' => $dips->id],
        ]);

        // Client "picks the source side" for the conflicting UUID.
        $response = $this->actingAs($alice)
            ->withIdempotencyKey()
            ->postJson($this->repoUrl($bundle, "/merge/resolve"), [
                'target_commit_id' => $commitA->id,
                'source_commit_id' => $commitB->id,
                'exercises' => [
                    ['uuid' => $benchUuid, 'exercise_id' => $bench->id],
                    ['uuid' => $ohpUuid, 'exercise_id' => $dips->id], // picked source side
                ],
            ]);

        $response->assertStatus(201);
        $response->assertJsonPath('data.parent_commit_id', $commitA->id);
        $response->assertJsonPath('data.merge_parent_commit_id', $commitB->id);
        $response->assertJsonCount(2, 'data.exercises');
    }

    // ── SQUASH RANGE (soft-delete intermediates, repoint parent) ────────

    public function test_owner_can_squash_linear_chain(): void
    {
        // root → c1 → c2 → c3. Squash root..c3 → c3 now has root as parent,
        // c1 and c2 are soft-deleted.
        $alice = User::factory()->create();
        $bench = $this->makeExercise($alice, 'public');
        $a = $this->makeExercise($alice, 'public');
        $b = $this->makeExercise($alice, 'public');
        $c = $this->makeExercise($alice, 'public');
        [$bundle, $root] = $this->seedBundle($alice, [$bench->id]);
        $benchUuid = $root->exercises()->first()->uuid;

        $c1 = $this->commit($alice, $bundle, $root, [
            ['uuid' => $benchUuid, 'exercise_id' => $bench->id],
            ['exercise_id' => $a->id],
        ]);
        $c2 = $this->commit($alice, $bundle, $c1, [
            ['uuid' => $benchUuid, 'exercise_id' => $bench->id],
            ['uuid' => $c1->exercises()->where('exercise_id', $a->id)->value('uuid'), 'exercise_id' => $a->id],
            ['exercise_id' => $b->id],
        ]);
        $c3 = $this->commit($alice, $bundle, $c2, [
            ['uuid' => $benchUuid, 'exercise_id' => $bench->id],
            ['uuid' => $c2->exercises()->where('exercise_id', $a->id)->value('uuid'), 'exercise_id' => $a->id],
            ['uuid' => $c2->exercises()->where('exercise_id', $b->id)->value('uuid'), 'exercise_id' => $b->id],
            ['exercise_id' => $c->id],
        ]);

        $response = $this->actingAs($alice)->postJson($this->repoUrl($bundle, "/squash"), [
            'from_commit_id' => $root->id,
            'to_commit_id' => $c3->id,
        ]);

        $response->assertOk();
        // c3 is now a direct child of root.
        $response->assertJsonPath('data.id', $c3->id);
        $this->assertSame($root->id, ExerciseBundleCommit::find($c3->id)->parent_commit_id);
        // c1 and c2 are soft-deleted.
        $this->assertSoftDeleted('exercise_bundle_commits', ['id' => $c1->id]);
        $this->assertSoftDeleted('exercise_bundle_commits', ['id' => $c2->id]);
        // root and c3 remain live.
        $this->assertDatabaseHas('exercise_bundle_commits', ['id' => $root->id, 'deleted_at' => null]);
        $this->assertDatabaseHas('exercise_bundle_commits', ['id' => $c3->id, 'deleted_at' => null]);
    }

    public function test_squash_rejects_same_from_and_to(): void
    {
        $alice = User::factory()->create();
        $bench = $this->makeExercise($alice, 'public');
        [$bundle, $root] = $this->seedBundle($alice, [$bench->id]);

        $response = $this->actingAs($alice)->postJson($this->repoUrl($bundle, "/squash"), [
            'from_commit_id' => $root->id,
            'to_commit_id' => $root->id,
        ]);

        $response->assertStatus(422);
        $response->assertJsonValidationErrors(['to_commit_id']);
    }

    public function test_squash_accepts_two_commit_range(): void
    {
        // Direct parent → child (no intermediate) — 2-commit squashes match
        // Git semantics and must succeed.
        $alice = User::factory()->create();
        $bench = $this->makeExercise($alice, 'public');
        $ohp = $this->makeExercise($alice, 'public');
        [$bundle, $root] = $this->seedBundle($alice, [$bench->id]);
        $benchUuid = $root->exercises()->first()->uuid;
        $child = $this->commit($alice, $bundle, $root, [
            ['uuid' => $benchUuid, 'exercise_id' => $bench->id],
            ['exercise_id' => $ohp->id],
        ]);

        $response = $this->actingAs($alice)->postJson($this->repoUrl($bundle, "/squash"), [
            'from_commit_id' => $root->id,
            'to_commit_id' => $child->id,
        ]);

        $response->assertStatus(200);
        $response->assertJsonPath('data.hash', fn ($hash) => is_string($hash) && strlen($hash) === 64);
    }

    public function test_squash_rejects_branched_intermediate(): void
    {
        // root → c1 → c2 → c3, but ALSO root → c1 → other (branching off c1).
        // Squashing root..c3 would lose the 'other' branch → rejected.
        $alice = User::factory()->create();
        $bench = $this->makeExercise($alice, 'public');
        $a = $this->makeExercise($alice, 'public');
        $b = $this->makeExercise($alice, 'public');
        $c = $this->makeExercise($alice, 'public');
        $d = $this->makeExercise($alice, 'public');
        [$bundle, $root] = $this->seedBundle($alice, [$bench->id]);
        $benchUuid = $root->exercises()->first()->uuid;

        $c1 = $this->commit($alice, $bundle, $root, [
            ['uuid' => $benchUuid, 'exercise_id' => $bench->id],
            ['exercise_id' => $a->id],
        ]);
        $c2 = $this->commit($alice, $bundle, $c1, [
            ['uuid' => $benchUuid, 'exercise_id' => $bench->id],
            ['uuid' => $c1->exercises()->where('exercise_id', $a->id)->value('uuid'), 'exercise_id' => $a->id],
            ['exercise_id' => $b->id],
        ]);
        $c3 = $this->commit($alice, $bundle, $c2, [
            ['uuid' => $benchUuid, 'exercise_id' => $bench->id],
            ['uuid' => $c2->exercises()->where('exercise_id', $a->id)->value('uuid'), 'exercise_id' => $a->id],
            ['uuid' => $c2->exercises()->where('exercise_id', $b->id)->value('uuid'), 'exercise_id' => $b->id],
            ['exercise_id' => $c->id],
        ]);

        // Branch off c1: a different child, creating a fork at c1.
        $this->commit($alice, $bundle, $c1, [
            ['uuid' => $benchUuid, 'exercise_id' => $bench->id],
            ['uuid' => $c1->exercises()->where('exercise_id', $a->id)->value('uuid'), 'exercise_id' => $a->id],
            ['exercise_id' => $d->id],
        ], 'Branch off c1');

        $response = $this->actingAs($alice)->postJson($this->repoUrl($bundle, "/squash"), [
            'from_commit_id' => $root->id,
            'to_commit_id' => $c3->id,
        ]);

        $response->assertStatus(422);
        $response->assertJsonPath(
            'message',
            'Cannot squash: other commits branch off the intermediate commits in this range.'
        );
    }

    public function test_squash_requires_owner(): void
    {
        // Non-owner cannot squash — owner-only policy gate.
        $alice = User::factory()->create();
        $bob = User::factory()->create();
        $bench = $this->makeExercise($alice, 'public');
        $ohp = $this->makeExercise($alice, 'public');
        $dips = $this->makeExercise($alice, 'public');
        [$bundle, $root] = $this->seedBundle($alice, [$bench->id]);
        $benchUuid = $root->exercises()->first()->uuid;

        $c1 = $this->commit($alice, $bundle, $root, [
            ['uuid' => $benchUuid, 'exercise_id' => $bench->id],
            ['exercise_id' => $ohp->id],
        ]);
        $c2 = $this->commit($alice, $bundle, $c1, [
            ['uuid' => $benchUuid, 'exercise_id' => $bench->id],
            ['uuid' => $c1->exercises()->where('exercise_id', $ohp->id)->value('uuid'), 'exercise_id' => $ohp->id],
            ['exercise_id' => $dips->id],
        ]);

        $response = $this->actingAs($bob)->postJson($this->repoUrl($bundle, "/squash"), [
            'from_commit_id' => $root->id,
            'to_commit_id' => $c2->id,
        ]);

        $response->assertStatus(403);
    }
}
