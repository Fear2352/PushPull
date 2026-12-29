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
 * Regression coverage for the workout-side analogue of MT-155
 * (vcs_engine_fixes.md Phase B.3). Workout block trees carry
 * `order_index` on both `workout_blocks` and `workout_block_exercise`.
 * When two merge branches contributed siblings at the same
 * `(parent, order_index)` with different UUIDs, the pre-fix merge
 * service produced a tree that the downstream
 * `WorkoutCommitService::validateResolvedBlockTree` then rejected as
 * "Duplicate order_index values found among sibling blocks." — the
 * user observed an unexpected 422 on what should have been a clean
 * auto-merge.
 *
 * `WorkoutMergeService::renumberOrderIndices` renumbers collisions
 * per sibling group at every nesting level (top-level blocks, child
 * blocks, exercises within a block). This file pins the HTTP-level
 * behaviour: the merge endpoint now returns 201 with renumbered
 * sibling order_indices instead of 422.
 */
class WorkoutMergeRenumberTest extends TestCase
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

    private function seedWorkout(User $owner, array $blocks, string $name = 'Push Day'): array
    {
        $response = $this->actingAs($owner)
            ->withIdempotencyKey()
            ->postJson($this->authedRepoCollectionUrl('workout'), [
                'name' => $name,
                'description' => 'Seeded.',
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

    private function commitOnWorkout(User $user, Workout $workout, int $parentCommitId, array $blocks, string $msg = 'Add'): WorkoutCommit
    {
        $response = $this->actingAs($user)
            ->withIdempotencyKey()
            ->postJson($this->repoUrl($workout, "/commits"), [
                'name' => $msg,
                'message' => $msg,
                'parent_commit_id' => $parentCommitId,
                'blocks' => $blocks,
            ]);
        $response->assertStatus(201);
        return WorkoutCommit::findOrFail($response->json('data.id'));
    }

    public function test_top_level_block_collision_across_branches_is_renumbered(): void
    {
        // Root: one straight_set block at order_index 0 with a single
        // bench exercise.
        // Target: appends a NEW top-level block at order_index 1 (ohp).
        // Source: appends a NEW top-level block at order_index 1 (dips).
        // Pre-fix: merge would build [block0, block1@1, block1'@1] →
        //          validator rejects "Duplicate order_index values found
        //          among sibling blocks." → 422.
        // Post-fix: renumberOrderIndices shifts the lex-larger block to
        //          order_index 2 → 201, three top-level blocks.
        $alice = User::factory()->create();
        $bench = $this->makeExercise($alice, 'public', true, 'Bench');
        $ohp = $this->makeExercise($alice, 'public', true, 'OHP');
        $dips = $this->makeExercise($alice, 'public', true, 'Dips');

        [$workout, $root] = $this->seedWorkout($alice, [[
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
        ]]);
        $rootBlock = $root->blocks()->first();
        $rootBlockUuid = $rootBlock->uuid;
        $rootExUuid = $rootBlock->exercises()->first()->uuid;

        $baseBlock = [
            'uuid' => $rootBlockUuid,
            'block_type_id' => $this->blockTypeId(),
            'order_index' => 0,
            'sets' => 3,
            'rest_after_round_seconds' => 90,
            'exercises' => [[
                'uuid' => $rootExUuid,
                'exercise_id' => $bench->id,
                'order_index' => 0,
                'target_rep_range_min' => 8,
                'target_rep_range_max' => 12,
            ]],
        ];

        $targetCommit = $this->commitOnWorkout($alice, $workout, $root->id, [
            $baseBlock,
            [
                'block_type_id' => $this->blockTypeId(),
                'order_index' => 1,
                'sets' => 3,
                'rest_after_round_seconds' => 90,
                'exercises' => [[
                    'exercise_id' => $ohp->id,
                    'order_index' => 0,
                    'target_rep_range_min' => 8,
                    'target_rep_range_max' => 12,
                ]],
            ],
        ], 'Target adds OHP block at order 1');

        $sourceCommit = $this->commitOnWorkout($alice, $workout, $root->id, [
            $baseBlock,
            [
                'block_type_id' => $this->blockTypeId(),
                'order_index' => 1,
                'sets' => 3,
                'rest_after_round_seconds' => 90,
                'exercises' => [[
                    'exercise_id' => $dips->id,
                    'order_index' => 0,
                    'target_rep_range_min' => 8,
                    'target_rep_range_max' => 12,
                ]],
            ],
        ], 'Source adds Dips block at order 1');

        $response = $this->actingAs($alice)
            ->withIdempotencyKey()
            ->postJson($this->repoUrl($workout, "/merge"), [
                'target_commit_id' => $targetCommit->id,
                'source_commit_id' => $sourceCommit->id,
            ]);

        $response->assertStatus(201);
        $response->assertJsonPath('data.parent_commit_id', $targetCommit->id);
        $response->assertJsonPath('data.merge_parent_commit_id', $sourceCommit->id);

        // Three top-level blocks total — none lost, none duplicated.
        $response->assertJsonCount(3, 'data.blocks');

        // Sibling order_indices are unique (this is the regression
        // assertion — pre-fix this would have been the 422 surface).
        $orderIndices = collect($response->json('data.blocks'))->pluck('order_index')->all();
        sort($orderIndices);
        $this->assertSame(
            [0, 1, 2],
            $orderIndices,
            'Top-level merge sibling blocks must have unique order_index values after renumber.'
        );
    }

    public function test_same_block_exercise_collision_is_renumbered(): void
    {
        // Root: one block with bench at order_index 0.
        // Target: adds a NEW exercise inside the same block at index 1 (ohp).
        // Source: adds a NEW exercise inside the same block at index 1 (dips).
        // Pre-fix: validator rejects with "Duplicate order_index found
        //          within a block." Post-fix: renumber shifts to 1 + 2.
        $alice = User::factory()->create();
        $bench = $this->makeExercise($alice, 'public', true, 'Bench');
        $ohp = $this->makeExercise($alice, 'public', true, 'OHP');
        $dips = $this->makeExercise($alice, 'public', true, 'Dips');

        [$workout, $root] = $this->seedWorkout($alice, [[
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
        ]]);
        $rootBlock = $root->blocks()->first();
        $rootBlockUuid = $rootBlock->uuid;
        $rootExUuid = $rootBlock->exercises()->first()->uuid;

        $exerciseStub = fn (int $id, int $order) => [
            'exercise_id' => $id,
            'order_index' => $order,
            'target_rep_range_min' => 8,
            'target_rep_range_max' => 12,
        ];

        $targetCommit = $this->commitOnWorkout($alice, $workout, $root->id, [[
            'uuid' => $rootBlockUuid,
            'block_type_id' => $this->blockTypeId(),
            'order_index' => 0,
            'sets' => 3,
            'rest_after_round_seconds' => 90,
            'exercises' => [
                array_merge(['uuid' => $rootExUuid], $exerciseStub($bench->id, 0)),
                $exerciseStub($ohp->id, 1),
            ],
        ]], 'Target adds OHP at index 1');

        $sourceCommit = $this->commitOnWorkout($alice, $workout, $root->id, [[
            'uuid' => $rootBlockUuid,
            'block_type_id' => $this->blockTypeId(),
            'order_index' => 0,
            'sets' => 3,
            'rest_after_round_seconds' => 90,
            'exercises' => [
                array_merge(['uuid' => $rootExUuid], $exerciseStub($bench->id, 0)),
                $exerciseStub($dips->id, 1),
            ],
        ]], 'Source adds Dips at index 1');

        $response = $this->actingAs($alice)
            ->withIdempotencyKey()
            ->postJson($this->repoUrl($workout, "/merge"), [
                'target_commit_id' => $targetCommit->id,
                'source_commit_id' => $sourceCommit->id,
            ]);

        $response->assertStatus(201);
        $response->assertJsonCount(1, 'data.blocks');

        // Three exercises in the merged block (bench + both new ones),
        // each with a unique order_index.
        $response->assertJsonCount(3, 'data.blocks.0.exercises');
        $orderIndices = collect($response->json('data.blocks.0.exercises'))
            ->pluck('order_index')
            ->all();
        sort($orderIndices);
        $this->assertSame([0, 1, 2], $orderIndices);
    }
}
