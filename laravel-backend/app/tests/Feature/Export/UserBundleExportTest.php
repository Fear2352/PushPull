<?php

namespace Tests\Feature\Export;

use App\Models\BlockType;
use App\Models\ExerciseBundleExercise;
use App\Models\ProgramDay;
use App\Models\ProgramDayItem;
use App\Models\User;
use App\Models\WorkoutBlock;
use App\Models\WorkoutBlockExercise;
use App\Models\WorkoutExerciseLog;
use App\Models\WorkoutLog;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Str;
use Tests\Concerns\CreatesAssets;
use Tests\TestCase;

/**
 * `delete_account.md` Phase C — profile-export endpoint + neutral-schema
 * invariant tests.
 *
 * Six cases (per the plan body):
 *   1. profile_export_includes_all_owned_assets
 *   2. profile_export_strips_identifying_fields
 *   3. profile_export_inlines_referenced_content
 *   4. profile_export_logs_inline_workout_snapshot
 *   5. profile_export_unauthenticated_returns_401
 *   6. per_asset_export_uses_neutral_schema (regression gate on the
 *      per-asset endpoints' shape — the strip-fields walk is the
 *      structural defence).
 */
class UserBundleExportTest extends TestCase
{
    use RefreshDatabase, CreatesAssets;

    /**
     * Keys that MUST NOT appear anywhere in an export response, walked
     * recursively from the top of the JSON tree. Mirrors the plan body's
     * stripped-fields list verbatim.
     */
    private const STRIPPED_KEYS = [
        'id',
        'uuid',
        'created_by',
        'creator',
        'user_id',
        'forked_origin_id',
        'is_forked',
        'commit_hash',
        'hash',
        'parent_commit_id',
        'merge_parent_commit_id',
        'slug',
        'created_at',
        'updated_at',
        'deleted_at',
        'email',
    ];

    protected function setUp(): void
    {
        parent::setUp();
        $this->seedLookups();
    }

    /**
     * Walk an array recursively and collect every key seen. Used by the
     * neutral-schema gate to assert the response strips every identifier.
     */
    private function allKeys(mixed $node, array &$collected = []): array
    {
        if (is_array($node)) {
            foreach ($node as $key => $value) {
                if (is_string($key)) {
                    $collected[$key] = true;
                }
                $this->allKeys($value, $collected);
            }
        }
        return $collected;
    }

    /**
     * Seed a workout commit with one block containing one exercise. Returns
     * the commit. The commit has structure:
     *   - 1 root WorkoutBlock (block_type = first lookup row, sets=3)
     *   - 1 WorkoutBlockExercise pointing at $exercise (target_rep_range 8-12)
     */
    private function seedWorkoutCommitWithContent(\App\Models\Workout $workout, \App\Models\Exercise $exercise): \App\Models\WorkoutCommit
    {
        $commit = $this->makeWorkoutCommit($workout, name: 'Push variant', message: 'Seeded for export tests');
        $blockType = BlockType::orderBy('id')->first();
        $block = WorkoutBlock::create([
            'uuid' => (string) Str::uuid(),
            'workout_commit_id' => $commit->id,
            'parent_block_id' => null,
            'order_index' => 0,
            'block_type_id' => $blockType->id,
            'sets' => 3,
            'rest_after_round_seconds' => 90,
        ]);
        WorkoutBlockExercise::create([
            'uuid' => (string) Str::uuid(),
            'workout_block_id' => $block->id,
            'exercise_id' => $exercise->id,
            'order_index' => 0,
            'target_rep_range_min' => 8,
            'target_rep_range_max' => 12,
        ]);
        return $commit;
    }

    public function test_profile_export_includes_all_owned_assets(): void
    {
        $user = User::factory()->create(['username' => 'paragh']);

        // Seed: 2 exercises, 1 bundle (1 commit), 1 workout (2 commits), 1 program (1 commit), 3 logs.
        $ex1 = $this->makeExercise($user, 'public', true, 'Bench Press');
        $ex2 = $this->makeExercise($user, 'private', true, 'Cable Fly');

        $bundle = $this->makeBundle($user, 'public', true, 'Push Bundle');
        $bundleCommit = $this->makeBundleCommit($bundle);
        ExerciseBundleExercise::create([
            'uuid' => (string) Str::uuid(),
            'exercise_bundle_commit_id' => $bundleCommit->id,
            'exercise_id' => $ex1->id,
        ]);

        $workout = $this->makeWorkout($user, 'public', true, 'Push Day');
        $this->seedWorkoutCommitWithContent($workout, $ex1);
        $this->seedWorkoutCommitWithContent($workout, $ex2);

        $program = $this->makeProgram($user, 'public', true, 'PPL');
        $programCommit = $this->makeProgramCommit($program);

        $programDay = ProgramDay::create([
            'uuid' => (string) Str::uuid(),
            'program_commit_id' => $programCommit->id,
            'day_index' => 1,
            'is_rest_day' => false,
        ]);
        $workoutCommitForProgram = $workout->commits->first();
        ProgramDayItem::create([
            'uuid' => (string) Str::uuid(),
            'program_day_id' => $programDay->id,
            'workout_commit_id' => $workoutCommitForProgram->id,
            'workout_modifier_json' => null,
        ]);

        $loggedCommit = $workout->commits->first();
        for ($i = 0; $i < 3; $i++) {
            $log = WorkoutLog::create([
                'user_id' => $user->id,
                'workout_commit_id' => $loggedCommit->id,
                'performed_at' => now()->subDays($i),
                'notes' => "Session $i",
                'rpe' => 7 + $i,
            ]);
            WorkoutExerciseLog::create([
                'workout_log_id' => $log->id,
                'workout_block_exercise_uuid' => (string) Str::uuid(),
                'exercise_id' => $ex1->id,
                'order_index' => 0,
                'set_index' => 0,
                'reps' => 10,
                'weight' => 80.0 + $i,
                'rir' => 2,
            ]);
        }

        $response = $this->actingAs($user)->getJson('/user/me/export');
        $response->assertOk();
        $response->assertHeader(
            'Content-Disposition',
            'attachment; filename="pushpull-export-paragh-'.now()->format('Y-m-d').'.json"',
        );

        $body = $response->json();
        $this->assertSame('1', $body['export_version']);
        $this->assertSame('paragh', $body['username_at_export']);
        $this->assertCount(2, $body['exercises']);
        $this->assertCount(1, $body['exercise_bundles']);
        $this->assertCount(1, $body['workouts']);
        $this->assertCount(2, $body['workouts'][0]['commits']);
        $this->assertCount(1, $body['programs']);
        $this->assertCount(3, $body['workout_logs']);
    }

    public function test_profile_export_strips_identifying_fields(): void
    {
        $user = User::factory()->create();
        $ex = $this->makeExercise($user, 'public');
        $workout = $this->makeWorkout($user, 'public');
        $this->seedWorkoutCommitWithContent($workout, $ex);

        $response = $this->actingAs($user)->getJson('/user/me/export');
        $response->assertOk();

        $allKeys = $this->allKeys($response->json());
        foreach (self::STRIPPED_KEYS as $forbidden) {
            $this->assertArrayNotHasKey(
                $forbidden,
                $allKeys,
                "Export response leaked the stripped key '$forbidden' somewhere in the tree.",
            );
        }
    }

    public function test_profile_export_inlines_referenced_content(): void
    {
        $user = User::factory()->create();
        $ex = $this->makeExercise($user, 'public', true, 'Bench Press');
        $workout = $this->makeWorkout($user, 'public', true, 'Push Day');
        $this->seedWorkoutCommitWithContent($workout, $ex);

        $body = $this->actingAs($user)->getJson('/user/me/export')->json();

        // Workout commit has its block tree inlined; the block has an
        // exercise, and the exercise is the FULL ExportExerciseResource
        // shape, NOT an `exercise_id` reference.
        $blocks = $body['workouts'][0]['commits'][0]['blocks'];
        $this->assertCount(1, $blocks);
        $blockExercises = $blocks[0]['exercises'];
        $this->assertCount(1, $blockExercises);
        $this->assertSame('Bench Press', $blockExercises[0]['exercise']['name']);
        $this->assertSame('public', $blockExercises[0]['exercise']['visibility']);
        $this->assertArrayNotHasKey('exercise_id', $blockExercises[0]);
        // The exercise object itself carries its full muscle list
        // (empty here because the test exercise has no muscles assigned —
        // important: the KEY must still exist with an array value).
        $this->assertIsArray($blockExercises[0]['exercise']['muscles']);
    }

    public function test_profile_export_logs_inline_workout_snapshot(): void
    {
        $user = User::factory()->create();
        $ex = $this->makeExercise($user, 'public', true, 'Bench Press');
        $workout = $this->makeWorkout($user, 'public', true, 'Push Day');
        $commit = $this->seedWorkoutCommitWithContent($workout, $ex);

        $log = WorkoutLog::create([
            'user_id' => $user->id,
            'workout_commit_id' => $commit->id,
            'performed_at' => now()->subDay(),
            'notes' => 'Heavy session',
            'rpe' => 9,
        ]);
        WorkoutExerciseLog::create([
            'workout_log_id' => $log->id,
            'workout_block_exercise_uuid' => (string) Str::uuid(),
            'exercise_id' => $ex->id,
            'order_index' => 0,
            'set_index' => 0,
            'reps' => 8,
            'weight' => 100.0,
            'rir' => 1,
        ]);

        $body = $this->actingAs($user)->getJson('/user/me/export')->json();

        $exportedLog = $body['workout_logs'][0];
        $this->assertNotNull($exportedLog['workout_snapshot']);
        $this->assertSame('Push Day', $exportedLog['workout_snapshot']['name']);
        // Snapshot's commit carries the full block tree.
        $snapshotBlocks = $exportedLog['workout_snapshot']['commit']['blocks'];
        $this->assertCount(1, $snapshotBlocks);
        $this->assertSame('Bench Press', $snapshotBlocks[0]['exercises'][0]['exercise']['name']);
        // Per-set actuals carry inline exercise content too.
        $this->assertCount(1, $exportedLog['exercise_actuals']);
        $this->assertSame('Bench Press', $exportedLog['exercise_actuals'][0]['exercise']['name']);
        $this->assertSame(8, $exportedLog['exercise_actuals'][0]['reps']);
        $this->assertEqualsWithDelta(100.0, $exportedLog['exercise_actuals'][0]['weight'], 0.001);
        // No `workout_commit_id` reference anywhere on the log.
        $this->assertArrayNotHasKey('workout_commit_id', $exportedLog);
    }

    public function test_profile_export_unauthenticated_returns_401(): void
    {
        $this->getJson('/user/me/export')->assertStatus(401);
    }

    public function test_per_asset_export_uses_neutral_schema(): void
    {
        // Auth-wall unification (2026-04-28): per-asset export is now
        // auth:sanctum-gated. actingAs to satisfy the auth gate; the test
        // is about envelope shape, not access control.
        $user = User::factory()->create();
        $exercise = $this->makeExercise($user, 'public', true, 'Bench Press');

        $response = $this->actingAs($user)->getJson($this->repoUrl($exercise, '/export'));
        $response->assertOk();

        $allKeys = $this->allKeys($response->json());
        foreach (self::STRIPPED_KEYS as $forbidden) {
            $this->assertArrayNotHasKey(
                $forbidden,
                $allKeys,
                "Per-asset export response leaked the stripped key '$forbidden'.",
            );
        }
        // Envelope keys ARE expected.
        $this->assertArrayHasKey('export_version', $allKeys);
        $this->assertArrayHasKey('asset_type', $allKeys);
        $this->assertArrayHasKey('exported_at', $allKeys);
        $this->assertArrayHasKey('data', $allKeys);
    }
}
