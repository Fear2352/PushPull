<?php

namespace Tests\Feature\Vcs;

use App\Models\BlockType;
use App\Models\User;
use App\Models\Workout;
use App\Models\WorkoutCommit;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Str;
use Tests\Concerns\CreatesAssets;
use Tests\TestCase;

/**
 * VCS commit + diff + merge tests for workouts. Workouts extend the bundle
 * semantics with a recursive BLOCK TREE — top-level blocks can contain both
 * exercises and child blocks, and `order_index` is a single shared sequence
 * across exercises and child blocks within the same parent (collisions
 * return 422).
 *
 * The UUID protocol applies independently to blocks and exercises (two
 * different UUID namespaces). Root commits can only be created via the
 * workout STORE flow; the POST /commits endpoint is child-only.
 *
 * These tests don't re-cover everything BundleCommitTest already pins —
 * they focus on the workout-specific surface: block tree shape,
 * order_index collision, block vs exercise UUID separation, and
 * merge-level block conflict detection.
 */
class WorkoutCommitTest extends TestCase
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
        return BlockType::where('name', $name)->firstOrFail()->id;
    }

    /**
     * Create a workout via the store endpoint with a simple block tree.
     * Returns [workout, rootCommit]. The root commit is what the store
     * flow produces automatically — it's the only way to create a root
     * commit on a workout via the API.
     */
    private function seedWorkout(User $owner, array $blocks, string $name = 'Push Day'): array
    {
        $response = $this->actingAs($owner)
            ->withIdempotencyKey()
            ->postJson($this->authedRepoCollectionUrl('workout'), [
                'name' => $name,
                'description' => 'Seeded workout.',
                'visibility_type_id' => $this->visibilityId('public'),
                'commit_name' => 'Initial',
                'commit_message' => 'Root.',
                'blocks' => $blocks,
            ]);
        $response->assertStatus(201);
        $workout = Workout::findOrFail($response->json('data.id'));
        $root = WorkoutCommit::where('workout_id', $workout->id)->firstOrFail();
        return [$workout, $root];
    }

    /** Convenience: a single top-level straight_set block with one exercise. */
    private function singleBlockTree(int $exerciseId, int $order = 0): array
    {
        return [[
            'block_type_id' => $this->blockTypeId(),
            'order_index' => 0,
            'sets' => 3,
            'rest_after_round_seconds' => 90,
            'exercises' => [[
                'exercise_id' => $exerciseId,
                'order_index' => $order,
                'target_rep_range_min' => 8,
                'target_rep_range_max' => 12,
            ]],
        ]];
    }

    // ── STORE / SHOW ─────────────────────────────────────────────────────

    public function test_root_commit_is_created_by_workout_store_flow(): void
    {
        $alice = User::factory()->create();
        $bench = $this->makeExercise($alice, 'public', true, 'Bench');
        [$workout, $root] = $this->seedWorkout($alice, $this->singleBlockTree($bench->id));

        $this->assertNull($root->parent_commit_id);
        // One top-level block, containing one exercise.
        $this->assertSame(1, $root->blocks()->whereNull('parent_block_id')->count());
        $block = $root->blocks()->first();
        $this->assertSame(1, $block->exercises()->count());
        $this->assertSame($bench->id, $block->exercises()->first()->exercise_id);
    }

    public function test_show_returns_commit_with_full_block_tree(): void
    {
        $alice = User::factory()->create();
        $bench = $this->makeExercise($alice, 'public', true, 'Bench');
        [$workout, $root] = $this->seedWorkout($alice, $this->singleBlockTree($bench->id));

        $response = $this->actingAs($alice)
            ->getJson($this->repoUrl($workout, "/commits/{$root->id}"));

        $response->assertOk();
        $response->assertJsonPath('data.id', $root->id);
        $response->assertJsonCount(1, 'data.blocks');
        $response->assertJsonPath('data.blocks.0.sets', 3);
        $response->assertJsonPath('data.blocks.0.block_type', 'straight_set');
        $response->assertJsonCount(1, 'data.blocks.0.exercises');
        $response->assertJsonPath('data.blocks.0.exercises.0.exercise.name', 'Bench');
    }

    /**
     * MT-190 contract fence — the commit-show payload must carry
     * `workout_name`, `workout_slug`, and `workout_creator: { id, username }`
     * so the frontend `/log/new` page can render the actual workout name in
     * its `<h1>` instead of the literal placeholder "Untitled workout".
     * Pre-fix the resource omitted these fields entirely; consumer fell back
     * to the placeholder.
     *
     * Fields are gated on `relationLoaded('workout')` in the resource so the
     * commits-list endpoint stays slim — see
     * `test_commits_list_does_not_include_workout_name_slug_creator` below.
     */
    public function test_show_includes_workout_name_slug_and_creator(): void
    {
        $alice = User::factory()->create();
        $bench = $this->makeExercise($alice, 'public', true, 'Bench');
        [$workout, $root] = $this->seedWorkout($alice, $this->singleBlockTree($bench->id));

        $response = $this->actingAs($alice)
            ->getJson($this->repoUrl($workout, "/commits/{$root->id}"));

        $response->assertOk();
        $response->assertJsonPath('data.workout_name', $workout->name);
        $response->assertJsonPath('data.workout_slug', $workout->slug);
        $response->assertJsonPath('data.workout_creator.id', $alice->id);
        $response->assertJsonPath('data.workout_creator.username', $alice->username);
        $this->assertSame(
            ['id', 'username'],
            array_keys($response->json('data.workout_creator')),
            'workout_creator embed must contain exactly id + username',
        );
    }

    /**
     * MT-190 negative fence — the commits-list endpoint intentionally does
     * NOT eager-load the parent workout (every list item belongs to the
     * same workout — redundant). The resource's `relationLoaded('workout')`
     * gate must keep list responses slim. Asserts the new fields are
     * absent from list rows.
     */
    public function test_commits_list_does_not_include_workout_name_slug_creator(): void
    {
        $alice = User::factory()->create();
        $bench = $this->makeExercise($alice, 'public', true, 'Bench');
        [$workout] = $this->seedWorkout($alice, $this->singleBlockTree($bench->id));

        $response = $this->actingAs($alice)
            ->getJson($this->repoUrl($workout, "/commits"));

        $response->assertOk();
        $row = $response->json('data.0');
        $this->assertIsArray($row);
        $this->assertArrayNotHasKey('workout_name', $row);
        $this->assertArrayNotHasKey('workout_slug', $row);
        $this->assertArrayNotHasKey('workout_creator', $row);
    }

    // ── CHILD COMMIT (UUID PROTOCOL FOR BLOCKS + EXERCISES) ──────────────

    public function test_child_commit_preserves_block_and_exercise_uuids(): void
    {
        // Supplying both the block UUID and the exercise UUID from the
        // parent keeps their identity across commits.
        $alice = User::factory()->create();
        $bench = $this->makeExercise($alice, 'public');
        [$workout, $root] = $this->seedWorkout($alice, $this->singleBlockTree($bench->id));
        $block = $root->blocks()->first();
        $blockUuid = $block->uuid;
        $exerciseUuid = $block->exercises()->first()->uuid;

        $response = $this->actingAs($alice)
            ->withIdempotencyKey()
            ->postJson($this->repoUrl($workout, "/commits"), [
                'name' => 'Tweak rest',
                'message' => 'Increase rest interval.',
                'parent_commit_id' => $root->id,
                'blocks' => [[
                    'uuid' => $blockUuid,
                    'block_type_id' => $this->blockTypeId(),
                    'order_index' => 0,
                    'sets' => 3,
                    'rest_after_round_seconds' => 120, // changed
                    'exercises' => [[
                        'uuid' => $exerciseUuid,
                        'exercise_id' => $bench->id,
                        'order_index' => 0,
                        'target_rep_range_min' => 8,
                        'target_rep_range_max' => 12,
                    ]],
                ]],
            ]);

        $response->assertStatus(201);
        $response->assertJsonPath('data.parent_commit_id', $root->id);
        $response->assertJsonPath('data.blocks.0.uuid', $blockUuid);
        $response->assertJsonPath('data.blocks.0.rest_after_round_seconds', 120);
        $response->assertJsonPath('data.blocks.0.exercises.0.uuid', $exerciseUuid);
    }

    public function test_child_commit_with_unknown_block_uuid_returns_422(): void
    {
        $alice = User::factory()->create();
        $bench = $this->makeExercise($alice, 'public');
        [$workout, $root] = $this->seedWorkout($alice, $this->singleBlockTree($bench->id));
        $madeUpUuid = (string) Str::uuid();

        $response = $this->actingAs($alice)
            ->withIdempotencyKey()
            ->postJson($this->repoUrl($workout, "/commits"), [
                'name' => 'Bad uuid',
                'message' => 'Should reject.',
                'parent_commit_id' => $root->id,
                'blocks' => [[
                    'uuid' => $madeUpUuid, // not in parent
                    'block_type_id' => $this->blockTypeId(),
                    'order_index' => 0,
                    'sets' => 3,
                    'rest_after_round_seconds' => 90,
                    'exercises' => [[
                        'exercise_id' => $bench->id,
                        'order_index' => 0,
                        'target_rep_range_min' => 8,
                        'target_rep_range_max' => 12,
                    ]],
                ]],
            ]);

        $response->assertStatus(422);
        $response->assertJsonValidationErrors(['blocks']);
    }

    public function test_child_commit_with_block_uuid_reused_as_exercise_uuid_is_rejected(): void
    {
        // Block and exercise UUIDs are separate namespaces — passing a
        // block's UUID as an exercise UUID should fail the per-namespace
        // parent snapshot check.
        $alice = User::factory()->create();
        $bench = $this->makeExercise($alice, 'public');
        [$workout, $root] = $this->seedWorkout($alice, $this->singleBlockTree($bench->id));
        $block = $root->blocks()->first();
        $blockUuid = $block->uuid;

        $response = $this->actingAs($alice)
            ->withIdempotencyKey()
            ->postJson($this->repoUrl($workout, "/commits"), [
                'name' => 'Cross-namespace',
                'message' => 'Should reject.',
                'parent_commit_id' => $root->id,
                'blocks' => [[
                    'uuid' => $blockUuid,
                    'block_type_id' => $this->blockTypeId(),
                    'order_index' => 0,
                    'sets' => 3,
                    'rest_after_round_seconds' => 90,
                    'exercises' => [[
                        'uuid' => $blockUuid, // block uuid used as exercise uuid
                        'exercise_id' => $bench->id,
                        'order_index' => 0,
                        'target_rep_range_min' => 8,
                        'target_rep_range_max' => 12,
                    ]],
                ]],
            ]);

        $response->assertStatus(422);
        $response->assertJsonValidationErrors(['blocks']);
    }

    // ── ORDER INDEX COLLISION ────────────────────────────────────────────

    public function test_child_block_and_exercise_at_same_order_index_returns_422(): void
    {
        // Within a parent block, order_index is shared across child blocks
        // and exercises. Two items with the same order_index must fail.
        $alice = User::factory()->create();
        $bench = $this->makeExercise($alice, 'public');
        [$workout, $root] = $this->seedWorkout($alice, $this->singleBlockTree($bench->id));
        $block = $root->blocks()->first();
        $blockUuid = $block->uuid;
        $exUuid = $block->exercises()->first()->uuid;

        $response = $this->actingAs($alice)
            ->withIdempotencyKey()
            ->postJson($this->repoUrl($workout, "/commits"), [
                'name' => 'Collide',
                'message' => 'Duplicate order_index.',
                'parent_commit_id' => $root->id,
                'blocks' => [[
                    'uuid' => $blockUuid,
                    'block_type_id' => $this->blockTypeId(),
                    'order_index' => 0,
                    'sets' => 3,
                    'rest_after_round_seconds' => 90,
                    'exercises' => [[
                        'uuid' => $exUuid,
                        'exercise_id' => $bench->id,
                        'order_index' => 0, // collides with child below
                        'target_rep_range_min' => 8,
                        'target_rep_range_max' => 12,
                    ]],
                    'children' => [[
                        'block_type_id' => $this->blockTypeId('Superset'),
                        'order_index' => 0, // collides with exercise above
                        'sets' => 1,
                        'rest_after_round_seconds' => 60,
                    ]],
                ]],
            ]);

        $response->assertStatus(422);
        $response->assertJsonValidationErrors(['blocks']);
    }

    public function test_top_level_blocks_cannot_share_order_index(): void
    {
        $alice = User::factory()->create();
        $bench = $this->makeExercise($alice, 'public');
        $ohp = $this->makeExercise($alice, 'public');
        [$workout, $root] = $this->seedWorkout($alice, $this->singleBlockTree($bench->id));

        $response = $this->actingAs($alice)
            ->withIdempotencyKey()
            ->postJson($this->repoUrl($workout, "/commits"), [
                'name' => 'Two roots',
                'message' => 'Collision at top level.',
                'parent_commit_id' => $root->id,
                'blocks' => [
                    [
                        'block_type_id' => $this->blockTypeId(),
                        'order_index' => 0,
                        'sets' => 1,
                        'rest_after_round_seconds' => 60,
                        'exercises' => [[
                            'exercise_id' => $bench->id,
                            'order_index' => 0,
                            'target_rep_range_min' => 8,
                            'target_rep_range_max' => 12,
                        ]],
                    ],
                    [
                        'block_type_id' => $this->blockTypeId(),
                        'order_index' => 0, // duplicate at top level
                        'sets' => 1,
                        'rest_after_round_seconds' => 60,
                        'exercises' => [[
                            'exercise_id' => $ohp->id,
                            'order_index' => 0,
                            'target_rep_range_min' => 8,
                            'target_rep_range_max' => 12,
                        ]],
                    ],
                ],
            ]);

        $response->assertStatus(422);
        $response->assertJsonValidationErrors(['blocks']);
    }

    // ── NESTED CHILDREN ──────────────────────────────────────────────────

    public function test_child_commit_with_nested_child_blocks_round_trips(): void
    {
        // Prove that a block containing a child block is stored + returned
        // with the full tree intact. This also exercises the recursive
        // resolveBlockTreeRecursive path.
        $alice = User::factory()->create();
        $bench = $this->makeExercise($alice, 'public');
        $ohp = $this->makeExercise($alice, 'public');
        [$workout, $root] = $this->seedWorkout($alice, $this->singleBlockTree($bench->id));
        $parentBlockUuid = $root->blocks()->first()->uuid;
        $benchExUuid = $root->blocks()->first()->exercises()->first()->uuid;

        $response = $this->actingAs($alice)
            ->withIdempotencyKey()
            ->postJson($this->repoUrl($workout, "/commits"), [
                'name' => 'Add nested block',
                'message' => 'Nesting.',
                'parent_commit_id' => $root->id,
                'blocks' => [[
                    'uuid' => $parentBlockUuid,
                    'block_type_id' => $this->blockTypeId(),
                    'order_index' => 0,
                    'sets' => 3,
                    'rest_after_round_seconds' => 90,
                    'exercises' => [[
                        'uuid' => $benchExUuid,
                        'exercise_id' => $bench->id,
                        'order_index' => 0,
                        'target_rep_range_min' => 8,
                        'target_rep_range_max' => 12,
                    ]],
                    'children' => [[
                        'block_type_id' => $this->blockTypeId('Superset'),
                        'order_index' => 1,
                        'sets' => 2,
                        'rest_after_round_seconds' => 45,
                        'exercises' => [[
                            'exercise_id' => $ohp->id,
                            'order_index' => 0,
                            'target_rep_range_min' => 10,
                            'target_rep_range_max' => 15,
                        ]],
                    ]],
                ]],
            ]);

        $response->assertStatus(201);
        $response->assertJsonCount(1, 'data.blocks');
        $response->assertJsonCount(1, 'data.blocks.0.children');
        $response->assertJsonPath('data.blocks.0.children.0.block_type', 'Superset');
        $response->assertJsonPath('data.blocks.0.children.0.exercises.0.exercise.id', $ohp->id);
    }

    // ── MERGE: BLOCK-LEVEL CONFLICTS ─────────────────────────────────────

    public function test_merge_auto_merges_non_conflicting_workout_changes(): void
    {
        // Root has one block with bench at order_index 0.
        // A adds ohp at order_index 1 (inside the same block, new UUID).
        // B adds dips at order_index 2 (inside the same block, new UUID).
        // No UUID collisions → auto-merge → both new exercises show up
        // in the merge commit's block, and no order_index collision since
        // A and B used disjoint indices. The merge service validates the
        // resolved tree on commit — this test pins that "disjoint
        // branches" auto-merge cleanly.
        $alice = User::factory()->create();
        $bench = $this->makeExercise($alice, 'public');
        $ohp = $this->makeExercise($alice, 'public');
        $dips = $this->makeExercise($alice, 'public');
        [$workout, $root] = $this->seedWorkout($alice, $this->singleBlockTree($bench->id));
        $block = $root->blocks()->first();
        $blockUuid = $block->uuid;
        $benchExUuid = $block->exercises()->first()->uuid;

        $commitA = $this->commitOnWorkout($alice, $workout, $root->id, [[
            'uuid' => $blockUuid,
            'block_type_id' => $this->blockTypeId(),
            'order_index' => 0,
            'sets' => 3,
            'rest_after_round_seconds' => 90,
            'exercises' => [
                ['uuid' => $benchExUuid, 'exercise_id' => $bench->id, 'order_index' => 0, 'target_rep_range_min' => 8, 'target_rep_range_max' => 12],
                ['exercise_id' => $ohp->id, 'order_index' => 1, 'target_rep_range_min' => 8, 'target_rep_range_max' => 12],
            ],
        ]]);

        $commitB = $this->commitOnWorkout($alice, $workout, $root->id, [[
            'uuid' => $blockUuid,
            'block_type_id' => $this->blockTypeId(),
            'order_index' => 0,
            'sets' => 3,
            'rest_after_round_seconds' => 90,
            'exercises' => [
                ['uuid' => $benchExUuid, 'exercise_id' => $bench->id, 'order_index' => 0, 'target_rep_range_min' => 8, 'target_rep_range_max' => 12],
                ['exercise_id' => $dips->id, 'order_index' => 2, 'target_rep_range_min' => 8, 'target_rep_range_max' => 12],
            ],
        ]]);

        $response = $this->actingAs($alice)
            ->withIdempotencyKey()
            ->postJson($this->repoUrl($workout, "/merge"), [
                'target_commit_id' => $commitA->id,
                'source_commit_id' => $commitB->id,
            ]);

        $response->assertStatus(201);
        $response->assertJsonPath('data.parent_commit_id', $commitA->id);
        $response->assertJsonPath('data.merge_parent_commit_id', $commitB->id);
        // The merge commit's block contains all three exercises.
        $response->assertJsonCount(1, 'data.blocks');
        $response->assertJsonCount(3, 'data.blocks.0.exercises');
    }

    public function test_merge_conflict_when_same_exercise_uuid_points_to_different_ids(): void
    {
        // Root has one block with bench.
        // A swaps bench → ohp (same UUID).
        // B swaps bench → dips (same UUID).
        // Conflict at the exercise UUID level.
        $alice = User::factory()->create();
        $bench = $this->makeExercise($alice, 'public');
        $ohp = $this->makeExercise($alice, 'public');
        $dips = $this->makeExercise($alice, 'public');
        [$workout, $root] = $this->seedWorkout($alice, $this->singleBlockTree($bench->id));
        $block = $root->blocks()->first();
        $blockUuid = $block->uuid;
        $benchExUuid = $block->exercises()->first()->uuid;

        $commitA = $this->commitOnWorkout($alice, $workout, $root->id, [[
            'uuid' => $blockUuid,
            'block_type_id' => $this->blockTypeId(),
            'order_index' => 0,
            'sets' => 3,
            'rest_after_round_seconds' => 90,
            'exercises' => [
                ['uuid' => $benchExUuid, 'exercise_id' => $ohp->id, 'order_index' => 0, 'target_rep_range_min' => 8, 'target_rep_range_max' => 12],
            ],
        ]]);
        $commitB = $this->commitOnWorkout($alice, $workout, $root->id, [[
            'uuid' => $blockUuid,
            'block_type_id' => $this->blockTypeId(),
            'order_index' => 0,
            'sets' => 3,
            'rest_after_round_seconds' => 90,
            'exercises' => [
                ['uuid' => $benchExUuid, 'exercise_id' => $dips->id, 'order_index' => 0, 'target_rep_range_min' => 8, 'target_rep_range_max' => 12],
            ],
        ]]);

        $response = $this->actingAs($alice)
            ->withIdempotencyKey()
            ->postJson($this->repoUrl($workout, "/merge"), [
                'target_commit_id' => $commitA->id,
                'source_commit_id' => $commitB->id,
            ]);

        $response->assertStatus(409);
        $response->assertJsonStructure(['message', 'conflicts' => ['conflicts']]);
    }

    // ── DIFF ─────────────────────────────────────────────────────────────

    public function test_diff_reports_block_and_exercise_changes(): void
    {
        $alice = User::factory()->create();
        $bench = $this->makeExercise($alice, 'public');
        $ohp = $this->makeExercise($alice, 'public');
        [$workout, $root] = $this->seedWorkout($alice, $this->singleBlockTree($bench->id));
        $block = $root->blocks()->first();
        $blockUuid = $block->uuid;
        $benchExUuid = $block->exercises()->first()->uuid;

        // Child: add a new top-level block with ohp, modify existing block's sets.
        $child = $this->commitOnWorkout($alice, $workout, $root->id, [
            [
                'uuid' => $blockUuid,
                'block_type_id' => $this->blockTypeId(),
                'order_index' => 0,
                'sets' => 5, // was 3
                'rest_after_round_seconds' => 90,
                'exercises' => [
                    ['uuid' => $benchExUuid, 'exercise_id' => $bench->id, 'order_index' => 0, 'target_rep_range_min' => 8, 'target_rep_range_max' => 12],
                ],
            ],
            [
                'block_type_id' => $this->blockTypeId(),
                'order_index' => 1, // new top-level block
                'sets' => 3,
                'rest_after_round_seconds' => 60,
                'exercises' => [
                    ['exercise_id' => $ohp->id, 'order_index' => 0, 'target_rep_range_min' => 8, 'target_rep_range_max' => 12],
                ],
            ],
        ]);

        $response = $this->actingAs($alice)
            ->getJson($this->repoUrl($workout, "/commits/{$root->id}/diff/{$child->id}"));

        $response->assertOk();
        $response->assertJsonStructure([
            'data' => [
                'blocks' => ['added', 'removed', 'modified', 'unchanged'],
                'exercises' => ['added', 'removed', 'modified', 'unchanged'],
            ],
        ]);
        // Modified block (same UUID, different sets).
        $response->assertJsonPath('data.blocks.modified.0.uuid', $blockUuid);
        // Added: one new top-level block (the one with ohp).
        $this->assertCount(1, $response->json('data.blocks.added'));
        // Added: one new exercise (ohp, with a new UUID).
        $this->assertCount(1, $response->json('data.exercises.added'));
    }

    /** Helper: post a child commit on a workout with the given block tree. */
    private function commitOnWorkout(User $user, Workout $workout, int $parentCommitId, array $blocks): WorkoutCommit
    {
        $response = $this->actingAs($user)
            ->withIdempotencyKey()
            ->postJson($this->repoUrl($workout, "/commits"), [
                'name' => 'Commit',
                'message' => 'Commit.',
                'parent_commit_id' => $parentCommitId,
                'blocks' => $blocks,
            ]);
        $response->assertStatus(201);
        return WorkoutCommit::findOrFail($response->json('data.id'));
    }
}
