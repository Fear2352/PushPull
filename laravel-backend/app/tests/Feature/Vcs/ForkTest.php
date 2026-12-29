<?php

namespace Tests\Feature\Vcs;

use App\Models\BlockType;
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
 * Fork tests for exercise bundles, workouts, and programs. The exercise
 * fork endpoint is already tested in ExerciseForkTest; this file pins the
 * contracts specific to the three VCS-backed repo types:
 *
 * - Forking creates a new repo owned by the caller, private visibility,
 *   is_forked=true, is_library=true (explicit fork), forked_origin_id
 *   set to the source repo ID.
 * - The fork's initial (root) commit is a deep copy of the source's
 *   latest tip, with fresh UUIDs on every tracked item (exercises in
 *   bundles, blocks + exercises in workouts, days + items in programs).
 * - The source's UUIDs and the fork's UUIDs must NOT overlap — that's
 *   the whole point of fresh UUIDs.
 * - Fork requires login (view gate). Cannot fork your own repo (403).
 *   Private repos 404 to non-owners.
 * - Program fork: referenced workouts owned by other users get
 *   implicit-forked (is_library=false); workouts owned by the caller
 *   are reused as-is in the new program commit.
 * - Idempotency-Key replay: same key → same fork (no duplicate).
 */
class ForkTest extends TestCase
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

    /** Seed a bundle with a root commit containing one exercise. */
    private function seedBundle(User $owner, string $name = 'Push Bundle'): array
    {
        $bench = $this->makeExercise($owner, 'public', true, 'Bench');
        $response = $this->actingAs($owner)
            ->withIdempotencyKey()
            ->postJson($this->authedRepoCollectionUrl('bundle'), [
                'name' => $name,
                'description' => 'Seeded.',
                'visibility_type_id' => $this->visibilityId('public'),
                'commit_name' => 'Initial',
                'commit_message' => 'Root.',
                'exercises' => [['exercise_id' => $bench->id]],
            ]);
        $response->assertStatus(201);
        $bundle = ExerciseBundle::findOrFail($response->json('data.id'));
        $root = ExerciseBundleCommit::where('exercise_bundle_id', $bundle->id)->firstOrFail();
        return [$bundle, $root, $bench];
    }

    /** Seed a workout with a root commit containing a single block with one exercise. */
    private function seedWorkout(User $owner, string $name = 'Push Day'): array
    {
        $bench = $this->makeExercise($owner, 'public', true, 'Bench');
        $response = $this->actingAs($owner)
            ->withIdempotencyKey()
            ->postJson($this->authedRepoCollectionUrl('workout'), [
                'name' => $name,
                'description' => 'Seeded.',
                'visibility_type_id' => $this->visibilityId('public'),
                'commit_name' => 'Initial',
                'commit_message' => 'Root.',
                'blocks' => [[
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
        $response->assertStatus(201);
        $workout = Workout::findOrFail($response->json('data.id'));
        $root = WorkoutCommit::where('workout_id', $workout->id)->firstOrFail();
        return [$workout, $root, $bench];
    }

    /** Seed a program with a root commit referencing one workout commit. */
    private function seedProgram(User $owner, WorkoutCommit $workoutCommit, string $name = 'Test Program'): array
    {
        $response = $this->actingAs($owner)
            ->withIdempotencyKey()
            ->postJson($this->authedRepoCollectionUrl('program'), [
                'name' => $name,
                'description' => 'Seeded.',
                'visibility_type_id' => $this->visibilityId('public'),
                'commit_name' => 'Initial',
                'commit_message' => 'Root.',
                'days' => [[
                    'day_index' => 0,
                    'is_rest_day' => false,
                    'items' => [['workout_commit_id' => $workoutCommit->id]],
                ]],
            ]);
        $response->assertStatus(201);
        $program = Program::findOrFail($response->json('data.id'));
        $root = ProgramCommit::where('program_id', $program->id)->firstOrFail();
        return [$program, $root];
    }

    // ── BUNDLE FORK ──────────────────────────────────────────────────────

    public function test_bundle_fork_creates_private_copy_with_fresh_uuids(): void
    {
        $alice = User::factory()->create();
        $bob = User::factory()->create();
        [$bundle, $root] = $this->seedBundle($alice);
        $sourceUuid = $root->exercises()->first()->uuid;

        $response = $this->actingAs($bob)
            ->withIdempotencyKey()
            ->postJson($this->repoUrl($bundle, "/fork"));

        $response->assertStatus(201);
        $response->assertJsonPath('data.creator.username', $bob->username);
        $response->assertJsonPath('data.visibility', 'private');
        $response->assertJsonPath('data.is_forked', true);
        $response->assertJsonPath('data.is_library', true);
        $response->assertJsonPath('data.forked_origin_id', $bundle->id);

        // New bundle has a fresh root commit (different hash) with a new
        // exercise snapshot UUID (must NOT be the same as the source's).
        $forkId = $response->json('data.id');
        $forkRoot = ExerciseBundleCommit::where('exercise_bundle_id', $forkId)->firstOrFail();
        $this->assertNotSame($root->hash, $forkRoot->hash);
        $forkUuid = $forkRoot->exercises()->first()->uuid;
        $this->assertNotSame($sourceUuid, $forkUuid);
    }

    public function test_cannot_fork_own_bundle(): void
    {
        $alice = User::factory()->create();
        [$bundle] = $this->seedBundle($alice);

        $response = $this->actingAs($alice)
            ->withIdempotencyKey()
            ->postJson($this->repoUrl($bundle, "/fork"));

        $response->assertStatus(403);
    }

    public function test_fork_private_bundle_returns_404_to_non_owner(): void
    {
        $alice = User::factory()->create();
        $bob = User::factory()->create();
        [$bundle] = $this->seedBundle($alice);
        $bundle->update(['visibility_type_id' => $this->visibilityId('private')]);

        $response = $this->actingAs($bob)
            ->withIdempotencyKey()
            ->postJson($this->repoUrl($bundle, "/fork"));

        $response->assertStatus(404);
    }

    public function test_bundle_fork_idempotency_replay_returns_same_fork(): void
    {
        $alice = User::factory()->create();
        $bob = User::factory()->create();
        [$bundle] = $this->seedBundle($alice);
        $key = (string) Str::uuid();

        $first = $this->actingAs($bob)
            ->withHeaders(['Idempotency-Key' => $key])
            ->postJson($this->repoUrl($bundle, "/fork"));
        $first->assertStatus(201);
        $firstId = $first->json('data.id');

        // Same key → cached response.
        $second = $this->actingAs($bob)
            ->withHeaders(['Idempotency-Key' => $key])
            ->postJson($this->repoUrl($bundle, "/fork"));
        $second->assertStatus(201);
        $second->assertJsonPath('data.id', $firstId);

        $this->assertSame(1, ExerciseBundle::where('forked_origin_id', $bundle->id)->count());
    }

    // ── WORKOUT FORK ─────────────────────────────────────────────────────

    public function test_workout_fork_deep_copies_block_tree_with_fresh_uuids(): void
    {
        $alice = User::factory()->create();
        $bob = User::factory()->create();
        [$workout, $root] = $this->seedWorkout($alice);
        $sourceBlockUuid = $root->blocks()->first()->uuid;
        $sourceExerciseUuid = $root->blocks()->first()->exercises()->first()->uuid;

        $response = $this->actingAs($bob)
            ->withIdempotencyKey()
            ->postJson($this->repoUrl($workout, "/fork"));

        $response->assertStatus(201);
        $response->assertJsonPath('data.creator.username', $bob->username);
        $response->assertJsonPath('data.visibility', 'private');
        $response->assertJsonPath('data.is_forked', true);
        $response->assertJsonPath('data.forked_origin_id', $workout->id);

        $forkId = $response->json('data.id');
        $forkRoot = WorkoutCommit::where('workout_id', $forkId)->firstOrFail();
        $forkBlock = $forkRoot->blocks()->first();
        // Block and exercise UUIDs are fresh in the fork.
        $this->assertNotSame($sourceBlockUuid, $forkBlock->uuid);
        $forkExercise = $forkBlock->exercises()->first();
        $this->assertNotSame($sourceExerciseUuid, $forkExercise->uuid);
    }

    public function test_workout_fork_implicitly_forks_exercises_not_owned_by_caller(): void
    {
        // Alice creates a workout with her own exercise.
        // Bob forks it — he doesn't own the exercise, so a private implicit
        // fork of the exercise is created (is_library=false), and the
        // fork's commit references the NEW exercise id.
        $alice = User::factory()->create();
        $bob = User::factory()->create();
        [$workout, $root, $bench] = $this->seedWorkout($alice);

        $response = $this->actingAs($bob)
            ->withIdempotencyKey()
            ->postJson($this->repoUrl($workout, "/fork"));

        $response->assertStatus(201);
        $forkId = $response->json('data.id');
        $forkRoot = WorkoutCommit::where('workout_id', $forkId)->firstOrFail();
        $forkExerciseId = $forkRoot->blocks()->first()->exercises()->first()->exercise_id;

        $this->assertNotSame($bench->id, $forkExerciseId);
        // The new exercise is owned by Bob, private, is_library=false
        // (implicit fork for dependency resolution).
        $this->assertDatabaseHas('exercises', [
            'id' => $forkExerciseId,
            'created_by' => $bob->id,
            'is_forked' => true,
            'forked_origin_id' => $bench->id,
            'is_library' => false,
        ]);
    }

    public function test_cannot_fork_own_workout(): void
    {
        $alice = User::factory()->create();
        [$workout] = $this->seedWorkout($alice);

        $this->actingAs($alice)
            ->withIdempotencyKey()
            ->postJson($this->repoUrl($workout, "/fork"))
            ->assertStatus(403);
    }

    // ── PROGRAM FORK ─────────────────────────────────────────────────────

    public function test_program_fork_deep_copies_day_tree_with_fresh_uuids(): void
    {
        $alice = User::factory()->create();
        $bob = User::factory()->create();
        [$workout, $workoutRoot] = $this->seedWorkout($alice);
        [$program, $root] = $this->seedProgram($alice, $workoutRoot);
        $sourceDayUuid = $root->days()->first()->uuid;
        $sourceItemUuid = $root->days()->first()->items()->first()->uuid;

        $response = $this->actingAs($bob)
            ->withIdempotencyKey()
            ->postJson($this->repoUrl($program, "/fork"));

        $response->assertStatus(201);
        $response->assertJsonPath('data.creator.username', $bob->username);
        $response->assertJsonPath('data.visibility', 'private');
        $response->assertJsonPath('data.is_forked', true);
        $response->assertJsonPath('data.forked_origin_id', $program->id);

        $forkId = $response->json('data.id');
        $forkRoot = ProgramCommit::where('program_id', $forkId)->firstOrFail();
        $forkDay = $forkRoot->days()->first();
        $forkItem = $forkDay->items()->first();
        $this->assertNotSame($sourceDayUuid, $forkDay->uuid);
        $this->assertNotSame($sourceItemUuid, $forkItem->uuid);
    }

    public function test_program_fork_implicitly_forks_referenced_workout_not_owned_by_caller(): void
    {
        // The workout referenced by the program's day item is owned by
        // Alice. When Bob forks the program, the referenced workout must
        // be implicitly forked (private, is_library=false) and the new
        // program commit references the NEW workout commit.
        $alice = User::factory()->create();
        $bob = User::factory()->create();
        [$workout, $workoutRoot] = $this->seedWorkout($alice);
        [$program] = $this->seedProgram($alice, $workoutRoot);

        $response = $this->actingAs($bob)
            ->withIdempotencyKey()
            ->postJson($this->repoUrl($program, "/fork"));

        $response->assertStatus(201);
        $forkId = $response->json('data.id');
        $forkRoot = ProgramCommit::where('program_id', $forkId)->firstOrFail();
        $forkItem = $forkRoot->days()->first()->items()->first();

        // The fork's day item does NOT reference the original workout commit.
        $this->assertNotSame($workoutRoot->id, $forkItem->workout_commit_id);

        // It references a fresh workout commit that belongs to a new workout
        // owned by Bob, forked from the source workout, with is_library=false.
        $newWorkoutCommit = WorkoutCommit::findOrFail($forkItem->workout_commit_id);
        $newWorkout = Workout::findOrFail($newWorkoutCommit->workout_id);
        $this->assertSame($bob->id, $newWorkout->created_by);
        $this->assertTrue($newWorkout->is_forked);
        $this->assertSame($workout->id, $newWorkout->forked_origin_id);
        $this->assertFalse($newWorkout->is_library);
    }

    public function test_cannot_fork_own_program(): void
    {
        $alice = User::factory()->create();
        [$workout, $workoutRoot] = $this->seedWorkout($alice);
        [$program] = $this->seedProgram($alice, $workoutRoot);

        $this->actingAs($alice)
            ->withIdempotencyKey()
            ->postJson($this->repoUrl($program, "/fork"))
            ->assertStatus(403);
    }

    public function test_fork_private_program_returns_404_to_non_owner(): void
    {
        $alice = User::factory()->create();
        $bob = User::factory()->create();
        [$workout, $workoutRoot] = $this->seedWorkout($alice);
        [$program] = $this->seedProgram($alice, $workoutRoot);
        $program->update(['visibility_type_id' => $this->visibilityId('private')]);

        $this->actingAs($bob)
            ->withIdempotencyKey()
            ->postJson($this->repoUrl($program, "/fork"))
            ->assertStatus(404);
    }

    // ── AUTH ─────────────────────────────────────────────────────────────

    public function test_bundle_fork_unauthenticated_returns_401(): void
    {
        $alice = User::factory()->create();
        [$bundle] = $this->seedBundle($alice);

        // seedBundle() calls actingAs($alice) which persists on the
        // Sanctum guard across requests in this test. Clear the guards
        // so the fork request actually goes out unauthenticated.
        $this->app['auth']->forgetGuards();

        $this->withIdempotencyKey()
            ->postJson($this->repoUrl($bundle, "/fork"))
            ->assertStatus(401);
    }

    public function test_workout_fork_unverified_returns_403(): void
    {
        $alice = User::factory()->create();
        [$workout] = $this->seedWorkout($alice);
        $bob = User::factory()->unverified()->create();

        $this->actingAs($bob)
            ->withIdempotencyKey()
            ->postJson($this->repoUrl($workout, "/fork"))
            ->assertStatus(403);
    }
}
