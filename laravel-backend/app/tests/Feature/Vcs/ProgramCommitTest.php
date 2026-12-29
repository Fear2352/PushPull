<?php

namespace Tests\Feature\Vcs;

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
 * VCS commit tests for programs. Programs reference workouts via
 * `program_day_items.workout_commit_id` — the UUID protocol applies
 * to both `program_days` (by day_index / uuid) and `program_day_items`
 * (by uuid), while `workout_commit_id` is a cross-repo reference to a
 * specific workout commit.
 *
 * Each day item can optionally carry a `workout_modifier_json` payload
 * that delta-modifies block/exercise fields at read time. The commit
 * create request validates the modifier JSON shape before hashing, so
 * this test also pins the validation contract.
 *
 * This test focuses on program-specific mechanics. Deep VCS mechanics
 * (hash determinism, duplicate replay, conflict shape) are covered
 * exhaustively in BundleCommitTest / BundleMergeSquashTest.
 */
class ProgramCommitTest extends TestCase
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
     * Seed a workout owned by $owner that programs can reference.
     * Returns the workout's root commit (what the store flow produces).
     */
    private function seedReferencedWorkout(User $owner, string $name = 'Push Day'): WorkoutCommit
    {
        $bench = $this->makeExercise($owner, 'public');
        $blockTypeId = \App\Models\BlockType::where('name', 'straight_set')->firstOrFail()->id;

        $response = $this->actingAs($owner)
            ->withIdempotencyKey()
            ->postJson($this->authedRepoCollectionUrl('workout'), [
                'name' => $name,
                'description' => 'Seeded workout for program tests.',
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
        $workoutId = $response->json('data.id');
        return WorkoutCommit::where('workout_id', $workoutId)->firstOrFail();
    }

    /**
     * Seed a program via the store endpoint with the given day list.
     * Returns [program, rootCommit].
     */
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

    // ── STORE / SHOW ─────────────────────────────────────────────────────

    public function test_root_commit_is_created_by_program_store_flow(): void
    {
        $alice = User::factory()->create();
        $workoutCommit = $this->seedReferencedWorkout($alice);

        [$program, $root] = $this->seedProgram($alice, [
            [
                'day_index' => 0,
                'is_rest_day' => false,
                'items' => [
                    ['workout_commit_id' => $workoutCommit->id],
                ],
            ],
            [
                'day_index' => 1,
                'is_rest_day' => true,
                'items' => [],
            ],
        ]);

        $this->assertNull($root->parent_commit_id);
        $this->assertSame(2, $root->days()->count());
        $workDay = $root->days()->where('day_index', 0)->first();
        $this->assertSame(1, $workDay->items()->count());
        $this->assertSame($workoutCommit->id, $workDay->items()->first()->workout_commit_id);
    }

    public function test_show_returns_commit_with_days_and_items(): void
    {
        $alice = User::factory()->create();
        $workoutCommit = $this->seedReferencedWorkout($alice);
        [$program, $root] = $this->seedProgram($alice, [
            [
                'day_index' => 0,
                'is_rest_day' => false,
                'items' => [['workout_commit_id' => $workoutCommit->id]],
            ],
        ]);

        $response = $this->actingAs($alice)
            ->getJson($this->repoUrl($program, "/commits/{$root->id}"));

        $response->assertOk();
        $response->assertJsonPath('data.id', $root->id);
        $response->assertJsonCount(1, 'data.days');
        $response->assertJsonPath('data.days.0.day_index', 0);
        $response->assertJsonCount(1, 'data.days.0.items');
        $response->assertJsonPath('data.days.0.items.0.workout_commit_id', $workoutCommit->id);
        // MT-186 / Phase 68 — `days_count` is the number of `program_days`
        // rows the commit owns. On show, the resource computes it from
        // the eager-loaded `days` relation; matches `count(data.days)`.
        $response->assertJsonPath('data.days_count', 1);
    }

    /**
     * MT-186 / Phase 68 — `days_count` contract test on the commit list
     * endpoint (which omits `days` itself). The frontend activation
     * dialog reads this field to compute the program's natural end date
     * for the End-date hint, so it has to be present on every list item
     * and match the actual day-row count even when `days` is not
     * eager-loaded. `withCount('days')` in the controller's index query
     * supplies the value.
     */
    public function test_commits_list_returns_days_count_per_commit(): void
    {
        $alice = User::factory()->create();
        $workoutCommit = $this->seedReferencedWorkout($alice);
        [$program] = $this->seedProgram($alice, [
            ['day_index' => 0, 'is_rest_day' => false, 'items' => [['workout_commit_id' => $workoutCommit->id]]],
            ['day_index' => 1, 'is_rest_day' => true, 'items' => []],
            ['day_index' => 2, 'is_rest_day' => false, 'items' => [['workout_commit_id' => $workoutCommit->id]]],
        ]);

        $response = $this->actingAs($alice)
            ->getJson($this->repoUrl($program, '/commits'));

        $response->assertOk();
        $response->assertJsonCount(1, 'data');
        // List endpoint omits `days` (gated on `relationLoaded`), so the
        // payload must NOT include the array itself…
        $response->assertJsonMissing(['days' => []]);
        // …but `days_count` MUST be present and accurate.
        $response->assertJsonPath('data.0.days_count', 3);
    }

    /**
     * MT-186 / Phase 68 — guard against the `days_count` value drifting
     * out of sync with the actual `program_commit_days` row count (e.g.
     * if a future caller forgets to add `withCount('days')` or
     * eager-load `days`). The resource's fallback chain ensures the
     * field is always populated, but it must always equal the live row
     * count too.
     */
    public function test_days_count_matches_actual_program_day_count(): void
    {
        $alice = User::factory()->create();
        $workoutCommit = $this->seedReferencedWorkout($alice);
        [$program, $root] = $this->seedProgram($alice, [
            ['day_index' => 0, 'is_rest_day' => false, 'items' => [['workout_commit_id' => $workoutCommit->id]]],
            ['day_index' => 1, 'is_rest_day' => true, 'items' => []],
            ['day_index' => 2, 'is_rest_day' => true, 'items' => []],
            ['day_index' => 3, 'is_rest_day' => false, 'items' => [['workout_commit_id' => $workoutCommit->id]]],
        ]);

        $listResponse = $this->actingAs($alice)
            ->getJson($this->repoUrl($program, '/commits'));
        $listResponse->assertOk();
        $listDaysCount = $listResponse->json('data.0.days_count');

        $showResponse = $this->actingAs($alice)
            ->getJson($this->repoUrl($program, "/commits/{$root->id}"));
        $showResponse->assertOk();
        $showDaysCount = $showResponse->json('data.days_count');

        $actualCount = \App\Models\ProgramDay::where('program_commit_id', $root->id)->count();

        $this->assertSame(4, $actualCount);
        $this->assertSame($actualCount, $listDaysCount, 'list `days_count` must match live row count');
        $this->assertSame($actualCount, $showDaysCount, 'show `days_count` must match live row count');
    }

    // ── CHILD COMMIT UUID PROTOCOL ───────────────────────────────────────

    public function test_child_commit_preserves_day_and_item_uuids(): void
    {
        $alice = User::factory()->create();
        $workoutCommit = $this->seedReferencedWorkout($alice);
        [$program, $root] = $this->seedProgram($alice, [
            [
                'day_index' => 0,
                'is_rest_day' => false,
                'items' => [['workout_commit_id' => $workoutCommit->id]],
            ],
        ]);
        $day = $root->days()->first();
        $dayUuid = $day->uuid;
        $item = $day->items()->first();
        $itemUuid = $item->uuid;

        $response = $this->actingAs($alice)
            ->withIdempotencyKey()
            ->postJson($this->repoUrl($program, "/commits"), [
                'name' => 'v2',
                'message' => 'Add rest day.',
                'parent_commit_id' => $root->id,
                'days' => [
                    [
                        'uuid' => $dayUuid,
                        'day_index' => 0,
                        'is_rest_day' => false,
                        'items' => [
                            ['uuid' => $itemUuid, 'workout_commit_id' => $workoutCommit->id],
                        ],
                    ],
                    [
                        // new day — no uuid
                        'day_index' => 1,
                        'is_rest_day' => true,
                        'items' => [],
                    ],
                ],
            ]);

        $response->assertStatus(201);
        $response->assertJsonCount(2, 'data.days');
        // Old day retains its UUID.
        $response->assertJsonPath('data.days.0.uuid', $dayUuid);
        $response->assertJsonPath('data.days.0.items.0.uuid', $itemUuid);
    }

    public function test_child_commit_with_unknown_day_uuid_returns_422(): void
    {
        $alice = User::factory()->create();
        $workoutCommit = $this->seedReferencedWorkout($alice);
        [$program, $root] = $this->seedProgram($alice, [
            [
                'day_index' => 0,
                'is_rest_day' => false,
                'items' => [['workout_commit_id' => $workoutCommit->id]],
            ],
        ]);
        $bogus = (string) Str::uuid();

        $response = $this->actingAs($alice)
            ->withIdempotencyKey()
            ->postJson($this->repoUrl($program, "/commits"), [
                'name' => 'Bad',
                'message' => 'Missing uuid.',
                'parent_commit_id' => $root->id,
                'days' => [
                    [
                        'uuid' => $bogus,
                        'day_index' => 0,
                        'is_rest_day' => false,
                        'items' => [['workout_commit_id' => $workoutCommit->id]],
                    ],
                ],
            ]);

        $response->assertStatus(422);
        $response->assertJsonValidationErrors(['days']);
    }

    // ── WORKOUT MODIFIER JSON ────────────────────────────────────────────

    public function test_workout_modifier_json_is_persisted(): void
    {
        // Program items can carry a workout_modifier_json with delta
        // modifications to the pinned workout commit. The commit service
        // should persist it verbatim.
        $alice = User::factory()->create();
        $workoutCommit = $this->seedReferencedWorkout($alice);
        $targetBlockUuid = $workoutCommit->blocks()->first()->uuid;

        $modifier = [
            'modifiers' => [[
                'target_uuid' => $targetBlockUuid,
                'target_type' => 'block',
                'field' => 'sets',
                'delta' => 1,
            ]],
        ];

        [$program, $root] = $this->seedProgram($alice, [
            [
                'day_index' => 0,
                'is_rest_day' => false,
                'items' => [[
                    'workout_commit_id' => $workoutCommit->id,
                    'workout_modifier_json' => $modifier,
                ]],
            ],
        ]);

        $item = $root->days()->first()->items()->first();
        $this->assertEquals($modifier, $item->workout_modifier_json);
    }

    public function test_workout_modifier_json_rejects_invalid_field_on_child_commit(): void
    {
        // The commit endpoint (but not the program store endpoint — its
        // FormRequest uses a different shape) validates modifier fields
        // via StoreProgramCommitRequest's `.field` rule with `in:`.
        $alice = User::factory()->create();
        $workoutCommit = $this->seedReferencedWorkout($alice);
        [$program, $root] = $this->seedProgram($alice, [
            [
                'day_index' => 0,
                'is_rest_day' => false,
                'items' => [['workout_commit_id' => $workoutCommit->id]],
            ],
        ]);
        $targetBlockUuid = $workoutCommit->blocks()->first()->uuid;
        $dayUuid = $root->days()->first()->uuid;
        $itemUuid = $root->days()->first()->items()->first()->uuid;

        $response = $this->actingAs($alice)
            ->withIdempotencyKey()
            ->postJson($this->repoUrl($program, "/commits"), [
                'name' => 'Bad modifier',
                'message' => 'Invalid field.',
                'parent_commit_id' => $root->id,
                'days' => [
                    [
                        'uuid' => $dayUuid,
                        'day_index' => 0,
                        'is_rest_day' => false,
                        'items' => [[
                            'uuid' => $itemUuid,
                            'workout_commit_id' => $workoutCommit->id,
                            'workout_modifier_json' => [
                                'modifiers' => [[
                                    'target_uuid' => $targetBlockUuid,
                                    'target_type' => 'block',
                                    'field' => 'unknown_field', // not in enum
                                    'delta' => 1,
                                ]],
                            ],
                        ]],
                    ],
                ],
            ]);

        $response->assertStatus(422);
        $response->assertJsonValidationErrors([
            'days.0.items.0.workout_modifier_json.modifiers.0.field',
        ]);
    }

    // ── workout_commit_id VALIDATION ────────────────────────────────────

    public function test_child_commit_rejects_nonexistent_workout_commit_id(): void
    {
        $alice = User::factory()->create();
        $workoutCommit = $this->seedReferencedWorkout($alice);
        [$program, $root] = $this->seedProgram($alice, [
            [
                'day_index' => 0,
                'is_rest_day' => false,
                'items' => [['workout_commit_id' => $workoutCommit->id]],
            ],
        ]);
        $dayUuid = $root->days()->first()->uuid;

        $response = $this->actingAs($alice)
            ->withIdempotencyKey()
            ->postJson($this->repoUrl($program, "/commits"), [
                'name' => 'Bad workout ref',
                'message' => 'Nonexistent.',
                'parent_commit_id' => $root->id,
                'days' => [
                    [
                        'uuid' => $dayUuid,
                        'day_index' => 0,
                        'is_rest_day' => false,
                        'items' => [[
                            'workout_commit_id' => 999999, // doesn't exist
                        ]],
                    ],
                ],
            ]);

        $response->assertStatus(422);
        $response->assertJsonValidationErrors(['days.0.items.0.workout_commit_id']);
    }

    // ── MERGE ────────────────────────────────────────────────────────────

    public function test_merge_of_two_program_branches_combining_days(): void
    {
        // Root: day 0 (workout) + day 1 (rest).
        // A: adds day 2 (workout).
        // B: adds day 3 (workout).
        // No UUID collisions → auto-merge → all 4 days in merge commit.
        $alice = User::factory()->create();
        $workoutCommit = $this->seedReferencedWorkout($alice);
        $secondWorkoutCommit = $this->seedReferencedWorkout($alice, 'Pull Day');

        [$program, $root] = $this->seedProgram($alice, [
            ['day_index' => 0, 'is_rest_day' => false, 'items' => [['workout_commit_id' => $workoutCommit->id]]],
            ['day_index' => 1, 'is_rest_day' => true, 'items' => []],
        ]);
        $rootDays = $root->days->keyBy('day_index');
        $day0Uuid = $rootDays[0]->uuid;
        $day0ItemUuid = $rootDays[0]->items()->first()->uuid;
        $day1Uuid = $rootDays[1]->uuid;

        $baseDays = [
            ['uuid' => $day0Uuid, 'day_index' => 0, 'is_rest_day' => false, 'items' => [
                ['uuid' => $day0ItemUuid, 'workout_commit_id' => $workoutCommit->id],
            ]],
            ['uuid' => $day1Uuid, 'day_index' => 1, 'is_rest_day' => true, 'items' => []],
        ];

        $commitA = $this->commitOnProgram($alice, $program, $root->id, array_merge($baseDays, [
            ['day_index' => 2, 'is_rest_day' => false, 'items' => [['workout_commit_id' => $workoutCommit->id]]],
        ]));

        $commitB = $this->commitOnProgram($alice, $program, $root->id, array_merge($baseDays, [
            ['day_index' => 3, 'is_rest_day' => false, 'items' => [['workout_commit_id' => $secondWorkoutCommit->id]]],
        ]));

        $response = $this->actingAs($alice)
            ->withIdempotencyKey()
            ->postJson($this->repoUrl($program, "/merge"), [
                'target_commit_id' => $commitA->id,
                'source_commit_id' => $commitB->id,
            ]);

        $response->assertStatus(201);
        $response->assertJsonPath('data.parent_commit_id', $commitA->id);
        $response->assertJsonPath('data.merge_parent_commit_id', $commitB->id);
        // Merge has all four days.
        $response->assertJsonCount(4, 'data.days');
    }

    // ── DIFF ─────────────────────────────────────────────────────────────

    public function test_diff_reports_day_and_item_changes(): void
    {
        $alice = User::factory()->create();
        $workoutCommit = $this->seedReferencedWorkout($alice);
        $secondWorkoutCommit = $this->seedReferencedWorkout($alice, 'Pull Day');
        [$program, $root] = $this->seedProgram($alice, [
            ['day_index' => 0, 'is_rest_day' => false, 'items' => [['workout_commit_id' => $workoutCommit->id]]],
        ]);
        $day = $root->days()->first();
        $dayUuid = $day->uuid;
        $itemUuid = $day->items()->first()->uuid;

        // Child: swap the item's workout to a different one, add a new day.
        $child = $this->commitOnProgram($alice, $program, $root->id, [
            [
                'uuid' => $dayUuid,
                'day_index' => 0,
                'is_rest_day' => false,
                'items' => [
                    ['uuid' => $itemUuid, 'workout_commit_id' => $secondWorkoutCommit->id],
                ],
            ],
            [
                'day_index' => 1,
                'is_rest_day' => true,
                'items' => [],
            ],
        ]);

        $response = $this->actingAs($alice)
            ->getJson($this->repoUrl($program, "/commits/{$root->id}/diff/{$child->id}"));

        $response->assertOk();
        $response->assertJsonStructure([
            'data' => [
                'days' => ['added', 'removed', 'modified', 'unchanged'],
                'items' => ['added', 'removed', 'modified', 'unchanged'],
            ],
        ]);
        // Modified item (same UUID, different workout_commit_id).
        $response->assertJsonPath('data.items.modified.0.uuid', $itemUuid);
        // Added day.
        $this->assertCount(1, $response->json('data.days.added'));
    }

    /** Helper: post a child commit on a program. */
    private function commitOnProgram(User $user, Program $program, int $parentCommitId, array $days): ProgramCommit
    {
        $response = $this->actingAs($user)
            ->withIdempotencyKey()
            ->postJson($this->repoUrl($program, "/commits"), [
                'name' => 'Commit',
                'message' => 'Commit.',
                'parent_commit_id' => $parentCommitId,
                'days' => $days,
            ]);
        $response->assertStatus(201);
        return ProgramCommit::findOrFail($response->json('data.id'));
    }
}
