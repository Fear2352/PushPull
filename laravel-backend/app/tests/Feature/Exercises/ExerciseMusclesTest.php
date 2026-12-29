<?php

namespace Tests\Feature\Exercises;

use App\Models\Category;
use App\Models\ExerciseMuscle;
use App\Models\Muscle;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Tests\Concerns\CreatesAssets;
use Tests\TestCase;

/**
 * Tests for `GET /exercises/{exercise}/muscles` and
 * `PUT /exercises/{exercise}/muscles`.
 *
 * The PUT route replaces all muscle assignments atomically. Idempotent
 * (no Idempotency-Key needed). Creator-only.
 */
class ExerciseMusclesTest extends TestCase
{
    use RefreshDatabase, CreatesAssets;

    protected function setUp(): void
    {
        parent::setUp();
        $this->seedLookups();
        // Auth-wall unification (2026-04-28): /users/.../exercises/.../muscles GET
        // is auth:sanctum-gated. Default an authenticated viewer; tests that need
        // a specific actor (creator vs non-creator) call actingAs() themselves.
        $this->actingAs(\App\Models\User::factory()->create());
    }

    public function test_get_muscles_returns_assignments_for_public_exercise(): void
    {
        $alice = User::factory()->create();
        $exercise = $this->makeExercise($alice, 'public');
        $chest = $this->muscleForGroup('Chest');
        $primary = Category::where('name', 'primary')->firstOrFail();
        ExerciseMuscle::create([
            'exercise_id' => $exercise->id,
            'muscle_id' => $chest->id,
            'category_id' => $primary->id,
        ]);

        $response = $this->getJson($this->repoUrl($exercise, "/muscles"));

        $response->assertOk();
        $response->assertJsonCount(1, 'data');
        $response->assertJsonPath('data.0.muscle_name', 'Upper chest');
        $response->assertJsonPath('data.0.muscle_group_name', 'Chest');
        $response->assertJsonPath('data.0.category_name', 'primary');
    }

    public function test_get_muscles_returns_empty_for_exercise_without_assignments(): void
    {
        $alice = User::factory()->create();
        $exercise = $this->makeExercise($alice, 'public');

        $response = $this->getJson($this->repoUrl($exercise, "/muscles"));

        $response->assertOk();
        $response->assertJsonCount(0, 'data');
    }

    public function test_creator_can_replace_muscle_assignments(): void
    {
        $alice = User::factory()->create();
        $exercise = $this->makeExercise($alice, 'public');
        $chest = $this->muscleForGroup('Chest');
        $triceps = $this->muscleForGroup('Triceps');
        $primary = Category::where('name', 'primary')->firstOrFail();
        $secondary = Category::where('name', 'secondary')->firstOrFail();

        $response = $this->actingAs($alice)->putJson(
            $this->repoUrl($exercise, "/muscles"),
            [
                'muscles' => [
                    ['muscle_id' => $chest->id, 'category_id' => $primary->id],
                    ['muscle_id' => $triceps->id, 'category_id' => $secondary->id],
                ],
            ]
        );

        $response->assertOk();
        $this->assertDatabaseHas('exercise_muscle', [
            'exercise_id' => $exercise->id,
            'muscle_id' => $chest->id,
            'category_id' => $primary->id,
        ]);
        $this->assertDatabaseHas('exercise_muscle', [
            'exercise_id' => $exercise->id,
            'muscle_id' => $triceps->id,
            'category_id' => $secondary->id,
        ]);
    }

    public function test_replace_overwrites_existing_assignments(): void
    {
        $alice = User::factory()->create();
        $exercise = $this->makeExercise($alice, 'public');
        $chest = $this->muscleForGroup('Chest');
        $back = $this->muscleForGroup('Lats');
        $primary = Category::where('name', 'primary')->firstOrFail();

        // Initial: chest only.
        ExerciseMuscle::create([
            'exercise_id' => $exercise->id,
            'muscle_id' => $chest->id,
            'category_id' => $primary->id,
        ]);

        // PUT with only Lats — chest assignment should be removed.
        $this->actingAs($alice)->putJson(
            $this->repoUrl($exercise, "/muscles"),
            ['muscles' => [['muscle_id' => $back->id, 'category_id' => $primary->id]]]
        )->assertOk();

        $this->assertDatabaseMissing('exercise_muscle', [
            'exercise_id' => $exercise->id,
            'muscle_id' => $chest->id,
        ]);
        $this->assertDatabaseHas('exercise_muscle', [
            'exercise_id' => $exercise->id,
            'muscle_id' => $back->id,
        ]);
    }

    public function test_non_creator_cannot_update_muscles(): void
    {
        $alice = User::factory()->create();
        $bob = User::factory()->create();
        $exercise = $this->makeExercise($alice, 'public');
        $chest = $this->muscleForGroup('Chest');
        $primary = Category::where('name', 'primary')->firstOrFail();

        $response = $this->actingAs($bob)->putJson(
            $this->repoUrl($exercise, "/muscles"),
            ['muscles' => [['muscle_id' => $chest->id, 'category_id' => $primary->id]]]
        );

        $response->assertStatus(403);
    }

    public function test_update_muscles_validates_muscle_id_exists(): void
    {
        $alice = User::factory()->create();
        $exercise = $this->makeExercise($alice, 'public');
        $primary = Category::where('name', 'primary')->firstOrFail();

        $response = $this->actingAs($alice)->putJson(
            $this->repoUrl($exercise, "/muscles"),
            ['muscles' => [['muscle_id' => 999999, 'category_id' => $primary->id]]]
        );

        $response->assertStatus(422);
    }

    public function test_update_muscles_validates_category_id_exists(): void
    {
        $alice = User::factory()->create();
        $exercise = $this->makeExercise($alice, 'public');
        $chest = $this->muscleForGroup('Chest');

        $response = $this->actingAs($alice)->putJson(
            $this->repoUrl($exercise, "/muscles"),
            ['muscles' => [['muscle_id' => $chest->id, 'category_id' => 999999]]]
        );

        $response->assertStatus(422);
    }

    public function test_update_muscles_with_empty_array_returns_422(): void
    {
        // The API treats "muscles=[]" as a validation failure ("at least
        // one muscle target is required") rather than silently clearing
        // the assignments. Pinning the contract here so a future loosening
        // of the rule is intentional and visible in the test diff.
        $alice = User::factory()->create();
        $exercise = $this->makeExercise($alice, 'public');

        $response = $this->actingAs($alice)->putJson(
            $this->repoUrl($exercise, "/muscles"),
            ['muscles' => []]
        );

        $response->assertStatus(422);
        $response->assertJsonValidationErrors(['muscles']);
    }
}
