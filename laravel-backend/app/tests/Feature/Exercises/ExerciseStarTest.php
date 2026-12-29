<?php

namespace Tests\Feature\Exercises;

use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Tests\Concerns\CreatesAssets;
use Tests\TestCase;

/**
 * Tests for `POST /exercises/{exercise}/star` and `DELETE /exercises/{exercise}/star`.
 *
 * Star/unstar are inherently idempotent (no `Idempotency-Key` required —
 * the route does not have `->middleware('idempotent')`). The `stars` table
 * has a UNIQUE(user_id, starable_*) constraint that prevents duplicates.
 */
class ExerciseStarTest extends TestCase
{
    use RefreshDatabase, CreatesAssets;

    protected function setUp(): void
    {
        parent::setUp();
        $this->seedLookups();
    }

    public function test_user_can_star_an_exercise(): void
    {
        $alice = User::factory()->create();
        $bob = User::factory()->create();
        $exercise = $this->makeExercise($alice, 'public');

        $response = $this->actingAs($bob)->postJson($this->repoUrl($exercise, "/star"));

        $response->assertOk();
        $response->assertJson(['message' => 'Exercise starred.']);
    }

    public function test_star_is_idempotent(): void
    {
        $alice = User::factory()->create();
        $bob = User::factory()->create();
        $exercise = $this->makeExercise($alice, 'public');

        // Two consecutive stars — both succeed, only one row in DB.
        $this->actingAs($bob)->postJson($this->repoUrl($exercise, "/star"))->assertOk();
        $this->actingAs($bob)->postJson($this->repoUrl($exercise, "/star"))->assertOk();

        // Confirm via the show endpoint that the count is 1, not 2.
        $response = $this->actingAs($bob)->getJson($this->repoUrl($exercise));
        $response->assertJsonPath('data.stars_count', 1);
    }

    public function test_user_can_unstar(): void
    {
        $alice = User::factory()->create();
        $bob = User::factory()->create();
        $exercise = $this->makeExercise($alice, 'public');

        $this->actingAs($bob)->postJson($this->repoUrl($exercise, "/star"))->assertOk();

        $response = $this->actingAs($bob)->deleteJson($this->repoUrl($exercise, "/star"));

        $response->assertOk();
        $response->assertJson(['message' => 'Exercise unstarred.']);

        $show = $this->actingAs($bob)->getJson($this->repoUrl($exercise));
        $show->assertJsonPath('data.stars_count', 0);
    }

    public function test_unstar_without_prior_star_is_safe(): void
    {
        $alice = User::factory()->create();
        $bob = User::factory()->create();
        $exercise = $this->makeExercise($alice, 'public');

        // Unstar without ever having starred — should still return 200.
        $this->actingAs($bob)->deleteJson($this->repoUrl($exercise, "/star"))->assertOk();
    }

    public function test_show_returns_is_starred_true_after_starring(): void
    {
        $alice = User::factory()->create();
        $bob = User::factory()->create();
        $exercise = $this->makeExercise($alice, 'public');

        $this->actingAs($bob)->postJson($this->repoUrl($exercise, "/star"))->assertOk();

        $response = $this->actingAs($bob)->getJson($this->repoUrl($exercise));
        $response->assertJsonPath('data.is_starred', true);
        $response->assertJsonPath('data.stars_count', 1);
    }

    public function test_show_returns_is_starred_false_when_not_starred(): void
    {
        $alice = User::factory()->create();
        $bob = User::factory()->create();
        $exercise = $this->makeExercise($alice, 'public');

        $response = $this->actingAs($bob)->getJson($this->repoUrl($exercise));
        $response->assertJsonPath('data.is_starred', false);
    }

    public function test_star_count_increments_independently_per_user(): void
    {
        $alice = User::factory()->create();
        $bob = User::factory()->create();
        $carol = User::factory()->create();
        $exercise = $this->makeExercise($alice, 'public');

        $this->actingAs($alice)->postJson($this->repoUrl($exercise, "/star"))->assertOk();
        $this->actingAs($bob)->postJson($this->repoUrl($exercise, "/star"))->assertOk();
        $this->actingAs($carol)->postJson($this->repoUrl($exercise, "/star"))->assertOk();

        $response = $this->actingAs($alice)->getJson($this->repoUrl($exercise));
        $response->assertJsonPath('data.stars_count', 3);
    }

    public function test_star_private_exercise_returns_404_for_non_creator(): void
    {
        $alice = User::factory()->create();
        $bob = User::factory()->create();
        $exercise = $this->makeExercise($alice, 'private');

        $response = $this->actingAs($bob)->postJson($this->repoUrl($exercise, "/star"));

        $response->assertStatus(404);
    }

    public function test_star_unauthenticated_returns_401(): void
    {
        $alice = User::factory()->create();
        $exercise = $this->makeExercise($alice, 'public');

        $this->postJson($this->repoUrl($exercise, "/star"))->assertStatus(401);
    }
}
