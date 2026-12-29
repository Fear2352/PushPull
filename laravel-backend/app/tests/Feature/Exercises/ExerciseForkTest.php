<?php

namespace Tests\Feature\Exercises;

use App\Models\Category;
use App\Models\Exercise;
use App\Models\ExerciseMuscle;
use App\Models\Muscle;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Str;
use Tests\Concerns\CreatesAssets;
use Tests\TestCase;

/**
 * Tests for `POST /exercises/{exercise}/fork`.
 *
 * Forking creates a deep copy owned by the caller with `is_forked=true`,
 * `is_library=true` (explicit fork), `visibility=private`, and a populated
 * `forked_origin_id`. Muscle assignments are copied. The route is wrapped
 * by the `EnsureIdempotency` middleware so requests must include an
 * `Idempotency-Key` header.
 */
class ExerciseForkTest extends TestCase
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

    public function test_user_can_fork_public_exercise(): void
    {
        $alice = User::factory()->create();
        $bob = User::factory()->create();
        $original = $this->makeExercise($alice, 'public', true, 'Bench Press');

        $response = $this->actingAs($bob)
            ->withIdempotencyKey()
            ->postJson($this->repoUrl($original, "/fork"));

        $response->assertStatus(201);
        $response->assertJsonPath('data.name', 'Bench Press');
        $response->assertJsonPath('data.is_forked', true);
        $response->assertJsonPath('data.visibility', 'private');
        $response->assertJsonPath('data.is_library', true);
        $response->assertJsonPath('data.forked_origin_id', $original->id);
        $response->assertJsonPath('data.creator.username', $bob->username);

        // The new exercise has a different ID from the original.
        $this->assertNotSame($original->id, $response->json('data.id'));
    }

    public function test_fork_copies_muscle_assignments(): void
    {
        $alice = User::factory()->create();
        $bob = User::factory()->create();
        $original = $this->makeExercise($alice, 'public');
        $chest = $this->muscleForGroup('Chest');
        $primary = Category::where('name', 'primary')->firstOrFail();
        ExerciseMuscle::create([
            'exercise_id' => $original->id,
            'muscle_id' => $chest->id,
            'category_id' => $primary->id,
        ]);

        $response = $this->actingAs($bob)
            ->withIdempotencyKey()
            ->postJson($this->repoUrl($original, "/fork"));

        $response->assertStatus(201);
        $newId = $response->json('data.id');
        $this->assertDatabaseHas('exercise_muscle', [
            'exercise_id' => $newId,
            'muscle_id' => $chest->id,
            'category_id' => $primary->id,
        ]);
    }

    public function test_owner_cannot_fork_their_own_exercise(): void
    {
        $alice = User::factory()->create();
        $original = $this->makeExercise($alice, 'public');

        $response = $this->actingAs($alice)
            ->withIdempotencyKey()
            ->postJson($this->repoUrl($original, "/fork"));

        $response->assertStatus(403);
    }

    public function test_fork_private_exercise_returns_404_for_non_creator(): void
    {
        $alice = User::factory()->create();
        $bob = User::factory()->create();
        $original = $this->makeExercise($alice, 'private');

        $response = $this->actingAs($bob)
            ->withIdempotencyKey()
            ->postJson($this->repoUrl($original, "/fork"));

        $response->assertStatus(404);
    }

    public function test_fork_unknown_exercise_returns_404(): void
    {
        $alice = User::factory()->create();

        $response = $this->actingAs($alice)
            ->withIdempotencyKey()
            ->postJson('/exercises/999999/fork');

        $response->assertStatus(404);
    }

    public function test_fork_unauthenticated_returns_401(): void
    {
        $alice = User::factory()->create();
        $original = $this->makeExercise($alice, 'public');

        $response = $this->withIdempotencyKey()
            ->postJson($this->repoUrl($original, "/fork"));

        $response->assertStatus(401);
    }

    public function test_fork_idempotency_key_replay_returns_same_response(): void
    {
        // Two POSTs with the same Idempotency-Key must produce only ONE
        // forked exercise — the middleware caches the first response and
        // returns it again on replay.
        $alice = User::factory()->create();
        $bob = User::factory()->create();
        $original = $this->makeExercise($alice, 'public');

        $key = (string) Str::uuid();

        $first = $this->actingAs($bob)
            ->withHeaders(['Idempotency-Key' => $key])
            ->postJson($this->repoUrl($original, "/fork"));
        $first->assertStatus(201);
        $firstId = $first->json('data.id');

        $second = $this->actingAs($bob)
            ->withHeaders(['Idempotency-Key' => $key])
            ->postJson($this->repoUrl($original, "/fork"));
        $second->assertStatus(201);
        $secondId = $second->json('data.id');

        $this->assertSame($firstId, $secondId);
        // Only ONE fork in the database.
        $this->assertSame(
            1,
            Exercise::where('forked_origin_id', $original->id)->count()
        );
    }
}
