<?php

namespace Tests\Feature\Commits;

use App\Models\Exercise;
use App\Models\ExerciseBundle;
use App\Models\ExerciseBundleCommit;
use App\Models\Program;
use App\Models\ProgramCommit;
use App\Models\User;
use App\Models\Workout;
use App\Models\WorkoutCommit;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Str;
use Tests\Concerns\CreatesAssets;
use Tests\TestCase;

/**
 * Phase H.3 — backend commit-service auto-fork invariant.
 *
 * Every write path that creates a commit (`createCommit` for bundles,
 * workouts, programs, plus `createMergeCommit` / `createSquashMergeCommit`
 * for merge-conflict resolution) runs an auto-fork pre-flight: any
 * cross-owner asset reference (`exercise_id` for bundle + workout
 * commits, `workout_commit_id` for program commits) is replaced with
 * the caller's fork of the origin before the snapshot rows are
 * written. Cross-owner writes therefore never land in the DB — the
 * stored commits reference only caller-owned assets.
 *
 * Dedupe: the auto-fork path reuses any existing fork of the origin
 * owned by the caller (explicit OR implicit — Phase H.2 broadened
 * dedupe). Within one commit the in-call `$map` cache keeps duplicate
 * references cheap; across commits the DB-level lookup in
 * `AutoForkService::findOrCreateImplicitFork` returns the same fork.
 */
class CrossOwnerAutoForkTest extends TestCase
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

    private function blockTypeId(string $name = 'straight_set'): int
    {
        return \App\Models\BlockType::where('name', $name)->firstOrFail()->id;
    }

    /**
     * Create a bundle via the STORE endpoint with a flat list of
     * `exercise_id`s. Returns [bundle, rootCommit]. The store flow
     * produces the root commit via `ExerciseBundleCommitService::createCommit`
     * — exactly the auto-fork path under test.
     */
    private function seedBundleWithRoot(User $owner, array $exerciseIds, ?string $name = null): array
    {
        $response = $this->actingAs($owner)
            ->withIdempotencyKey()
            ->postJson($this->authedRepoCollectionUrl('bundle'), [
                'name' => $name ?? 'Seed Bundle ' . Str::uuid(),
                'description' => 'Seeded.',
                'visibility_type_id' => $this->visibilityId('public'),
                'commit_name' => 'Initial',
                'commit_message' => 'Root.',
                'exercises' => array_map(fn ($id) => ['exercise_id' => $id], $exerciseIds),
            ]);
        $response->assertStatus(201);
        $bundle = ExerciseBundle::findOrFail($response->json('data.id'));
        $commit = ExerciseBundleCommit::where('exercise_bundle_id', $bundle->id)->firstOrFail();
        return [$bundle, $commit];
    }

    /**
     * Create a workout via the STORE endpoint with a one-block tree
     * referencing each of the given exercise IDs in order. Returns
     * [workout, rootCommit]. The store flow produces the root commit
     * via `WorkoutCommitService::createCommit` — the H.3 path.
     */
    private function seedWorkoutWithRoot(User $owner, array $exerciseIds, ?string $name = null): array
    {
        $response = $this->actingAs($owner)
            ->withIdempotencyKey()
            ->postJson($this->authedRepoCollectionUrl('workout'), [
                'name' => $name ?? 'Seed Workout ' . Str::uuid(),
                'description' => 'Seeded.',
                'visibility_type_id' => $this->visibilityId('public'),
                'commit_name' => 'Initial',
                'commit_message' => 'Root.',
                'blocks' => [[
                    'block_type_id' => $this->blockTypeId(),
                    'order_index' => 0,
                    'sets' => 3,
                    'rest_after_round_seconds' => 90,
                    'exercises' => array_values(array_map(fn ($id, $index) => [
                        'exercise_id' => $id,
                        'order_index' => $index,
                        'target_rep_range_min' => 8,
                        'target_rep_range_max' => 12,
                    ], $exerciseIds, array_keys($exerciseIds))),
                ]],
            ]);
        $response->assertStatus(201);
        $workout = Workout::findOrFail($response->json('data.id'));
        $commit = WorkoutCommit::where('workout_id', $workout->id)->firstOrFail();
        return [$workout, $commit];
    }

    /**
     * Seed an owned workout with one exercise. Useful helper for
     * program-commit tests where the picker would reference a workout
     * commit belonging to another user.
     */
    private function seedOwnedWorkoutCommit(User $owner): WorkoutCommit
    {
        $bench = $this->makeExercise($owner, 'public');
        [, $commit] = $this->seedWorkoutWithRoot($owner, [$bench->id]);
        return $commit;
    }

    // ── 1. BUNDLE COMMIT auto-forks cross-owner exercise ────────────────

    public function test_bundle_commit_auto_forks_cross_owner_exercise(): void
    {
        $alice = User::factory()->create();
        $bob = User::factory()->create();

        // Alice owns a public exercise; Bob references it directly when
        // seeding his own bundle. Without auto-fork, Bob's bundle commit
        // would embed Alice's exercise id — a cross-owner snapshot row.
        $alicesBench = $this->makeExercise($alice, 'public', true, 'Bench Press');

        [, $rootCommit] = $this->seedBundleWithRoot($bob, [$alicesBench->id], 'Bobs Push');

        // The snapshot row points at a DIFFERENT exercise — Bob's fork,
        // not Alice's origin.
        $snapshotExerciseId = $rootCommit->exercises()->value('exercise_id');
        $this->assertNotSame($alicesBench->id, $snapshotExerciseId, 'Commit must reference fork, not origin.');

        $fork = Exercise::findOrFail($snapshotExerciseId);
        $this->assertSame($alicesBench->id, $fork->forked_origin_id);
        $this->assertSame($bob->id, $fork->created_by);
        $this->assertFalse((bool) $fork->is_library, 'Auto-fork must be implicit (is_library=false).');
    }

    // ── 2. WORKOUT COMMIT auto-forks cross-owner exercise ───────────────

    public function test_workout_commit_auto_forks_cross_owner_exercise(): void
    {
        $alice = User::factory()->create();
        $bob = User::factory()->create();

        $alicesBench = $this->makeExercise($alice, 'public', true, 'Bench Press');

        [, $rootCommit] = $this->seedWorkoutWithRoot($bob, [$alicesBench->id], 'Bobs Push Workout');

        $block = $rootCommit->blocks()->first();
        $snapshotExerciseId = $block->exercises()->value('exercise_id');
        $this->assertNotSame($alicesBench->id, $snapshotExerciseId);

        $fork = Exercise::findOrFail($snapshotExerciseId);
        $this->assertSame($alicesBench->id, $fork->forked_origin_id);
        $this->assertSame($bob->id, $fork->created_by);
        $this->assertFalse((bool) $fork->is_library);
    }

    // ── 3. PROGRAM COMMIT auto-forks cross-owner workout_commit_id ──────

    public function test_program_commit_auto_forks_cross_owner_workout_commit(): void
    {
        $alice = User::factory()->create();
        $bob = User::factory()->create();

        // Alice seeds a workout Bob wants to reference. Bob creates a
        // program that cites Alice's workout commit directly.
        $alicesBench = $this->makeExercise($alice, 'public', true, 'Bench');
        [$alicesWorkout, $alicesWorkoutCommit] = $this->seedWorkoutWithRoot($alice, [$alicesBench->id], 'Alices Push');

        $response = $this->actingAs($bob)
            ->withIdempotencyKey()
            ->postJson($this->authedRepoCollectionUrl('program'), [
                'name' => 'Bobs Program',
                'description' => 'Uses Alices workout.',
                'visibility_type_id' => $this->visibilityId('public'),
                'commit_name' => 'Initial',
                'commit_message' => 'Root.',
                'days' => [[
                    'day_index' => 0,
                    'is_rest_day' => false,
                    'items' => [
                        ['workout_commit_id' => $alicesWorkoutCommit->id],
                    ],
                ]],
            ]);
        $response->assertStatus(201);

        $program = Program::findOrFail($response->json('data.id'));
        $root = ProgramCommit::where('program_id', $program->id)->firstOrFail();
        $item = $root->days()->where('day_index', 0)->first()->items()->first();

        // The item references a DIFFERENT commit — the tip of Bob's fork
        // of Alice's workout.
        $this->assertNotSame($alicesWorkoutCommit->id, $item->workout_commit_id);
        $forkTipCommit = WorkoutCommit::findOrFail($item->workout_commit_id);
        $forkedWorkout = Workout::findOrFail($forkTipCommit->workout_id);
        $this->assertSame($alicesWorkout->id, $forkedWorkout->forked_origin_id);
        $this->assertSame($bob->id, $forkedWorkout->created_by);
        $this->assertFalse((bool) $forkedWorkout->is_library);

        // The forked workout recursively auto-forked Alice's exercise —
        // Bob's library now contains an implicit fork of Alice's bench.
        $bobsBench = Exercise::where('forked_origin_id', $alicesBench->id)
            ->where('created_by', $bob->id)
            ->first();
        $this->assertNotNull($bobsBench, 'Recursive exercise auto-fork must land too.');
    }

    // ── 4. MIXED-OWNERSHIP commit — only cross-owner auto-forks ─────────

    public function test_mixed_ownership_bundle_commit_only_forks_cross_owner(): void
    {
        $alice = User::factory()->create();
        $bob = User::factory()->create();

        // Bob owns 3 of his own exercises; Alice owns 2 he will reference.
        $bobsSquat = $this->makeExercise($bob, 'public', true, 'Squat');
        $bobsDeadlift = $this->makeExercise($bob, 'public', true, 'Deadlift');
        $bobsRow = $this->makeExercise($bob, 'public', true, 'Row');
        $alicesBench = $this->makeExercise($alice, 'public', true, 'Bench');
        $alicesOhp = $this->makeExercise($alice, 'public', true, 'OHP');

        [, $rootCommit] = $this->seedBundleWithRoot(
            $bob,
            [$bobsSquat->id, $bobsDeadlift->id, $bobsRow->id, $alicesBench->id, $alicesOhp->id],
            'Bobs Mix',
        );

        $snapshotIds = $rootCommit->exercises()->pluck('exercise_id')->all();

        // Bob's own exercises pass through identity-mapped.
        $this->assertContains($bobsSquat->id, $snapshotIds);
        $this->assertContains($bobsDeadlift->id, $snapshotIds);
        $this->assertContains($bobsRow->id, $snapshotIds);

        // Alice's exercises are replaced by Bob's implicit forks.
        $this->assertNotContains($alicesBench->id, $snapshotIds);
        $this->assertNotContains($alicesOhp->id, $snapshotIds);

        // Exactly 2 implicit forks created — no shadow forks for owned exercises.
        $bobsImplicitForks = Exercise::where('created_by', $bob->id)
            ->where('is_library', false)
            ->whereNotNull('forked_origin_id')
            ->pluck('forked_origin_id')
            ->all();
        sort($bobsImplicitForks);
        $expected = [$alicesBench->id, $alicesOhp->id];
        sort($expected);
        $this->assertSame($expected, $bobsImplicitForks);
    }

    // ── 5. IN-CALL DEDUPE — same cross-owner ref twice in one commit ────

    public function test_same_cross_owner_exercise_referenced_twice_yields_one_fork(): void
    {
        $alice = User::factory()->create();
        $bob = User::factory()->create();
        $alicesBench = $this->makeExercise($alice, 'public', true, 'Bench');

        // Bob's workout has a single block with two rows both referencing
        // Alice's bench (two sets of the same exercise pattern).
        $response = $this->actingAs($bob)
            ->withIdempotencyKey()
            ->postJson($this->authedRepoCollectionUrl('workout'), [
                'name' => 'Double Bench',
                'visibility_type_id' => $this->visibilityId('public'),
                'commit_name' => 'Initial',
                'commit_message' => 'Root.',
                'blocks' => [[
                    'block_type_id' => $this->blockTypeId(),
                    'order_index' => 0,
                    'sets' => 3,
                    'rest_after_round_seconds' => 90,
                    'exercises' => [
                        ['exercise_id' => $alicesBench->id, 'order_index' => 0, 'target_rep_range_min' => 8, 'target_rep_range_max' => 12],
                        ['exercise_id' => $alicesBench->id, 'order_index' => 1, 'target_rep_range_min' => 6, 'target_rep_range_max' => 10],
                    ],
                ]],
            ]);
        $response->assertStatus(201);

        // Exactly ONE implicit fork of Alice's bench, referenced by BOTH
        // snapshot rows.
        $forks = Exercise::where('created_by', $bob->id)
            ->where('forked_origin_id', $alicesBench->id)
            ->get();
        $this->assertCount(1, $forks, 'Duplicate refs in one commit must not duplicate the fork.');

        $workout = Workout::findOrFail($response->json('data.id'));
        $commit = WorkoutCommit::where('workout_id', $workout->id)->firstOrFail();
        $snapshotIds = $commit->blocks()->first()->exercises()->pluck('exercise_id')->all();
        $this->assertSame([$forks[0]->id, $forks[0]->id], $snapshotIds);
    }

    // ── 6. CROSS-COMMIT DEDUPE — same origin in two separate commits ────

    public function test_same_cross_owner_exercise_across_two_commits_reuses_single_fork(): void
    {
        $alice = User::factory()->create();
        $bob = User::factory()->create();
        $alicesBench = $this->makeExercise($alice, 'public', true, 'Bench');

        // Bob seeds a bundle referencing Alice's bench.
        $this->seedBundleWithRoot($bob, [$alicesBench->id], 'Bundle 1');

        // Bob seeds a second, independent bundle also referencing the same bench.
        $this->seedBundleWithRoot($bob, [$alicesBench->id], 'Bundle 2');

        // Still only ONE implicit fork of Alice's bench — the H.2 dedupe
        // via `AutoForkService::findOrCreateImplicitFork` reuses the
        // existing fork on the second pass.
        $forks = Exercise::where('created_by', $bob->id)
            ->where('forked_origin_id', $alicesBench->id)
            ->get();
        $this->assertCount(1, $forks, 'Second commit must reuse the fork from the first.');
    }

    // ── 7. INITIAL CREATE — auto-fork lands on root commit (H.3.5) ──────

    public function test_initial_workout_create_with_cross_owner_ref_auto_forks(): void
    {
        // Pins H.3.5: the store flow goes through the commit service
        // and inherits the auto-fork pre-flight for free. Without the
        // pre-flight, initial creation would either fail validation or
        // embed a cross-owner snapshot row.
        $alice = User::factory()->create();
        $bob = User::factory()->create();
        $alicesBench = $this->makeExercise($alice, 'public', true, 'Bench');

        [, $rootCommit] = $this->seedWorkoutWithRoot($bob, [$alicesBench->id], 'Bobs Initial');

        $snapshotId = $rootCommit->blocks()->first()->exercises()->value('exercise_id');
        $fork = Exercise::findOrFail($snapshotId);
        $this->assertSame($bob->id, $fork->created_by);
        $this->assertSame($alicesBench->id, $fork->forked_origin_id);
    }

    // ── 8. MERGE RESOLVE — user-picked cross-owner ref auto-forks (H.3.6)

    public function test_merge_resolve_with_cross_owner_exercise_auto_forks(): void
    {
        // Pins H.3.6: when the user picks a cross-owner exercise in the
        // merge-conflict resolver, the resolved merge commit must embed
        // the user's implicit fork (not the origin).
        $alice = User::factory()->create();
        $bob = User::factory()->create();

        // Three Bob-owned exercises produce a real conflict: target and
        // source each modify the same uuid to DIFFERENT Bob-owned
        // values. Alice's public exercise only enters at resolve time,
        // via the picker the user swaps in from the source="public" pill.
        $bobsBench = $this->makeExercise($bob, 'public', true, 'Bench');
        $bobsBenchV2 = $this->makeExercise($bob, 'public', true, 'Bench V2');
        $bobsRow = $this->makeExercise($bob, 'public', true, 'Row');
        $alicesBench = $this->makeExercise($alice, 'public', true, 'Alices Bench');

        [$bundle, $root] = $this->seedBundleWithRoot($bob, [$bobsBench->id], 'Resolver Bundle');

        $rootExerciseUuid = $root->exercises()->value('uuid');
        $targetResp = $this->actingAs($bob)
            ->withIdempotencyKey()
            ->postJson($this->repoUrl($bundle, '/commits'), [
                'name' => 'Target',
                'message' => 'Swap to V2.',
                'parent_commit_id' => $root->id,
                'exercises' => [
                    ['uuid' => $rootExerciseUuid, 'exercise_id' => $bobsBenchV2->id],
                ],
            ]);
        $targetResp->assertStatus(201);
        $targetId = $targetResp->json('data.id');

        // Source branch changes the same uuid to a DIFFERENT Bob-owned
        // exercise — forces a real 3-way merge conflict.
        $sourceResp = $this->actingAs($bob)
            ->withIdempotencyKey()
            ->postJson($this->repoUrl($bundle, '/commits'), [
                'name' => 'Source',
                'message' => 'Swap to Row.',
                'parent_commit_id' => $root->id,
                'exercises' => [
                    ['uuid' => $rootExerciseUuid, 'exercise_id' => $bobsRow->id],
                ],
            ]);
        $sourceResp->assertStatus(201);
        $sourceId = $sourceResp->json('data.id');

        // Attempt auto-merge — should conflict since both modified the same uuid.
        $this->actingAs($bob)
            ->withIdempotencyKey()
            ->postJson($this->repoUrl($bundle, '/merge'), [
                'target_commit_id' => $targetId,
                'source_commit_id' => $sourceId,
            ])->assertStatus(409);

        // Bob resolves by picking Alice's cross-owner exercise instead.
        $resolveResp = $this->actingAs($bob)
            ->withIdempotencyKey()
            ->postJson($this->repoUrl($bundle, '/merge/resolve'), [
                'target_commit_id' => $targetId,
                'source_commit_id' => $sourceId,
                'exercises' => [
                    ['uuid' => $rootExerciseUuid, 'exercise_id' => $alicesBench->id],
                ],
            ]);
        $resolveResp->assertStatus(201);
        $mergeCommit = ExerciseBundleCommit::findOrFail($resolveResp->json('data.id'));

        // The merge commit's snapshot must reference Bob's fork, not Alice's origin.
        $snapshotId = $mergeCommit->exercises()->value('exercise_id');
        $this->assertNotSame($alicesBench->id, $snapshotId);
        $fork = Exercise::findOrFail($snapshotId);
        $this->assertSame($bob->id, $fork->created_by);
        $this->assertSame($alicesBench->id, $fork->forked_origin_id);
    }

    // ── 9. DEDUPE WITH PRE-EXISTING EXPLICIT FORK ───────────────────────

    public function test_commit_auto_fork_reuses_existing_explicit_fork(): void
    {
        // Pins the broadened dedupe scope from H.2 addendum: if the
        // user already has an EXPLICIT fork of the cross-owner source,
        // the auto-fork pre-flight reuses it rather than creating a
        // shadow implicit fork. Keeps the library lean + avoids a slug
        // collision on the R2 partial unique index.
        $alice = User::factory()->create();
        $bob = User::factory()->create();
        $alicesBench = $this->makeExercise($alice, 'public', true, 'Bench');

        // Bob clicks the public Fork button (explicit) — creates a
        // library copy of Alice's bench.
        $forkService = app(\App\Services\ForkService::class);
        $bobsExplicitFork = $forkService->forkExercise($alicesBench, $bob->id, explicit: true);
        $this->assertTrue((bool) $bobsExplicitFork->is_library);

        // Now Bob authors a workout referencing Alice's ORIGIN bench.
        [, $rootCommit] = $this->seedWorkoutWithRoot($bob, [$alicesBench->id], 'Bobs Push');

        $snapshotId = $rootCommit->blocks()->first()->exercises()->value('exercise_id');

        // The snapshot points at Bob's EXISTING explicit fork — no shadow
        // implicit fork created.
        $this->assertSame($bobsExplicitFork->id, $snapshotId);
        $forkCount = Exercise::where('created_by', $bob->id)
            ->where('forked_origin_id', $alicesBench->id)
            ->count();
        $this->assertSame(1, $forkCount);
    }
}
