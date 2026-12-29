<?php

namespace Tests\Feature\Vcs;

use App\Models\Program;
use App\Models\ProgramCommit;
use App\Models\User;
use App\Models\WorkoutCommit;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Str;
use Tests\Concerns\CreatesAssets;
use Tests\TestCase;

/**
 * Regression coverage for MT-155 — three-way program merges where both
 * branches contributed days at the same `day_index` but with different
 * UUIDs were writing duplicate-`day_index` rows verbatim
 * (`program_commit_days` has no `(commit_id, day_index)` unique
 * constraint, so the bad write persisted and surfaced as the
 * "Day 4 + Day 4" symptom in the program builder).
 *
 * `ProgramMergeService::renumberDayIndices` (vcs_engine_fixes.md
 * Phase B.1) shifts the second collider to the next available
 * `day_index`, cascading past any pre-existing rows. This file pins
 * the HTTP-level behaviour end-to-end.
 *
 * Pure-unit coverage of the helper algorithm itself lives in
 * `tests/Unit/Services/Merge/ProgramMergeServiceTest.php`.
 */
class ProgramMergeRenumberTest extends TestCase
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

    private function seedReferencedWorkout(User $owner, string $name = 'Push Day'): WorkoutCommit
    {
        $bench = $this->makeExercise($owner, 'public');
        $blockTypeId = \App\Models\BlockType::where('name', 'straight_set')->firstOrFail()->id;

        $response = $this->actingAs($owner)
            ->withIdempotencyKey()
            ->postJson($this->authedRepoCollectionUrl('workout'), [
                'name' => $name,
                'description' => 'Seeded.',
                'visibility_type_id' => $this->visibilityId('public'),
                'commit_name' => 'Initial',
                'commit_message' => 'Root.',
                'blocks' => [[
                    'block_type_id' => $blockTypeId,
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
        $response->assertStatus(201);
        return WorkoutCommit::where('workout_id', $response->json('data.id'))->firstOrFail();
    }

    private function seedProgram(User $owner, array $days, string $name = 'Test Program'): array
    {
        $response = $this->actingAs($owner)
            ->withIdempotencyKey()
            ->postJson($this->authedRepoCollectionUrl('program'), [
                'name' => $name,
                'description' => 'Seeded.',
                'visibility_type_id' => $this->visibilityId('public'),
                'commit_name' => 'Initial',
                'commit_message' => 'Root.',
                'days' => $days,
            ]);
        $response->assertStatus(201);
        $program = Program::findOrFail($response->json('data.id'));
        $root = ProgramCommit::where('program_id', $program->id)->firstOrFail();
        return [$program, $root];
    }

    private function commitOnProgram(User $user, Program $program, int $parentCommitId, array $days, string $msg = 'Add day'): ProgramCommit
    {
        $response = $this->actingAs($user)
            ->withIdempotencyKey()
            ->postJson($this->repoUrl($program, "/commits"), [
                'name' => $msg,
                'message' => $msg,
                'parent_commit_id' => $parentCommitId,
                'days' => $days,
            ]);
        $response->assertStatus(201);
        return ProgramCommit::findOrFail($response->json('data.id'));
    }

    public function test_merge_with_same_day_index_renumbers_to_unique_indices(): void
    {
        // MT-155 fixture: 3-day base, target adds day 4 (workout A),
        // source adds day 4 (workout B). The two day-4 rows have
        // different UUIDs so the three-way merge keeps both — the
        // renumber must shift one of them so the merge commit ends up
        // with five sequentially-numbered days, no duplicates.
        $alice = User::factory()->create();
        $workoutA = $this->seedReferencedWorkout($alice, 'Push');
        $workoutB = $this->seedReferencedWorkout($alice, 'Pull');

        // Root: days 0, 1, 2 (each pointing at workoutA).
        [$program, $root] = $this->seedProgram($alice, [
            ['day_index' => 0, 'is_rest_day' => false, 'items' => [['workout_commit_id' => $workoutA->id]]],
            ['day_index' => 1, 'is_rest_day' => false, 'items' => [['workout_commit_id' => $workoutA->id]]],
            ['day_index' => 2, 'is_rest_day' => false, 'items' => [['workout_commit_id' => $workoutA->id]]],
        ]);
        $rootDays = $root->days->keyBy('day_index');
        $baseDays = [];
        foreach ([0, 1, 2] as $i) {
            $day = $rootDays[$i];
            $baseDays[] = [
                'uuid' => $day->uuid,
                'day_index' => $i,
                'is_rest_day' => false,
                'items' => [[
                    'uuid' => $day->items()->first()->uuid,
                    'workout_commit_id' => $workoutA->id,
                ]],
            ];
        }

        // Target branch: adds a NEW day at index 3 (workoutA).
        $targetCommit = $this->commitOnProgram($alice, $program, $root->id, array_merge($baseDays, [
            ['day_index' => 3, 'is_rest_day' => false, 'items' => [['workout_commit_id' => $workoutA->id]]],
        ]), 'Target adds day 4');

        // Source branch: also adds a NEW day at index 3, but with a
        // distinct UUID (auto-generated server-side because we don't
        // pass `uuid`) and a different workout reference.
        $sourceCommit = $this->commitOnProgram($alice, $program, $root->id, array_merge($baseDays, [
            ['day_index' => 3, 'is_rest_day' => false, 'items' => [['workout_commit_id' => $workoutB->id]]],
        ]), 'Source adds day 4');

        // Sanity: the two added days have different UUIDs.
        $targetDay3 = $targetCommit->days->where('day_index', 3)->first();
        $sourceDay3 = $sourceCommit->days->where('day_index', 3)->first();
        $this->assertNotSame($targetDay3->uuid, $sourceDay3->uuid);

        $response = $this->actingAs($alice)
            ->withIdempotencyKey()
            ->postJson($this->repoUrl($program, "/merge"), [
                'target_commit_id' => $targetCommit->id,
                'source_commit_id' => $sourceCommit->id,
            ]);

        $response->assertStatus(201);
        $response->assertJsonPath('data.parent_commit_id', $targetCommit->id);
        $response->assertJsonPath('data.merge_parent_commit_id', $sourceCommit->id);

        // 5 days total in the merge commit.
        $response->assertJsonCount(5, 'data.days');

        // Every day_index is unique — this is the regression assertion.
        $mergedDayIndices = collect($response->json('data.days'))->pluck('day_index')->all();
        sort($mergedDayIndices);
        $this->assertSame(
            [0, 1, 2, 3, 4],
            $mergedDayIndices,
            'Merge commit must produce sequentially-numbered days when both branches contributed at the same index.'
        );

        // Verify at the DB level that the persisted rows match — the
        // bug surface was duplicate rows in `program_commit_days`.
        $mergeCommit = ProgramCommit::findOrFail($response->json('data.id'));
        $persistedIndices = $mergeCommit->days()->pluck('day_index')->sort()->values()->all();
        $this->assertSame([0, 1, 2, 3, 4], $persistedIndices);
        $this->assertSame(count($persistedIndices), count(array_unique($persistedIndices)));
    }

    public function test_merge_renumber_is_idempotent_under_repeat_request(): void
    {
        // Re-running the merge with the same idempotency key must
        // return the SAME commit hash (idempotent end-to-end), and
        // re-running with a fresh idempotency key must produce a
        // commit with the SAME content (renumber is deterministic →
        // hash matches → DuplicateCommitException returns the existing
        // merge commit).
        $alice = User::factory()->create();
        $workoutA = $this->seedReferencedWorkout($alice, 'Push');
        $workoutB = $this->seedReferencedWorkout($alice, 'Pull');

        [$program, $root] = $this->seedProgram($alice, [
            ['day_index' => 0, 'is_rest_day' => false, 'items' => [['workout_commit_id' => $workoutA->id]]],
        ]);
        $rootDay = $root->days()->first();
        $baseDays = [[
            'uuid' => $rootDay->uuid,
            'day_index' => 0,
            'is_rest_day' => false,
            'items' => [['uuid' => $rootDay->items()->first()->uuid, 'workout_commit_id' => $workoutA->id]],
        ]];

        $targetCommit = $this->commitOnProgram($alice, $program, $root->id, array_merge($baseDays, [
            ['day_index' => 1, 'is_rest_day' => false, 'items' => [['workout_commit_id' => $workoutA->id]]],
        ]));
        $sourceCommit = $this->commitOnProgram($alice, $program, $root->id, array_merge($baseDays, [
            ['day_index' => 1, 'is_rest_day' => false, 'items' => [['workout_commit_id' => $workoutB->id]]],
        ]));

        $first = $this->actingAs($alice)
            ->withIdempotencyKey()
            ->postJson($this->repoUrl($program, "/merge"), [
                'target_commit_id' => $targetCommit->id,
                'source_commit_id' => $sourceCommit->id,
            ]);
        $first->assertStatus(201);
        $firstHash = $first->json('data.hash');

        // Second request with a fresh idempotency key — same merge
        // input, deterministic renumber → same canonical content →
        // same hash → backend returns the existing commit.
        $second = $this->actingAs($alice)
            ->withIdempotencyKey()
            ->postJson($this->repoUrl($program, "/merge"), [
                'target_commit_id' => $targetCommit->id,
                'source_commit_id' => $sourceCommit->id,
            ]);
        $second->assertStatus(200); // DuplicateCommitException → 200
        $this->assertSame($firstHash, $second->json('data.hash'));
    }
}
