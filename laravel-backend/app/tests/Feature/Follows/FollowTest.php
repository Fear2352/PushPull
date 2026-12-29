<?php

namespace Tests\Feature\Follows;

use App\Models\Follow;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Tests\TestCase;

/**
 * Tests for `POST /users/{username}/follow` and `DELETE /users/{username}/follow`.
 *
 * Both endpoints are idempotent: follow uses `firstOrCreate`, unfollow
 * uses unconditional delete. Self-follow is blocked with 422. Verifying
 * follower_count goes through the user profile endpoint after the
 * mutation, since the count is computed via `withCount('followers')`.
 */
class FollowTest extends TestCase
{
    use RefreshDatabase;

    public function test_authenticated_user_can_follow_another_user(): void
    {
        $alice = User::factory()->create(['username' => 'alice']);
        $bob = User::factory()->create(['username' => 'bob']);

        $response = $this->actingAs($alice)->postJson('/users/bob/follow');

        $response->assertOk();
        $response->assertJson(['message' => 'Following bob.']);
        $this->assertDatabaseHas('follows', [
            'follower_id' => $alice->id,
            'following_id' => $bob->id,
        ]);
    }

    public function test_follow_is_idempotent(): void
    {
        $alice = User::factory()->create(['username' => 'alice']);
        $bob = User::factory()->create(['username' => 'bob']);

        // Two follow calls should produce a single row, both returning 200.
        $this->actingAs($alice)->postJson('/users/bob/follow')->assertOk();
        $this->actingAs($alice)->postJson('/users/bob/follow')->assertOk();

        $this->assertSame(
            1,
            Follow::where('follower_id', $alice->id)
                ->where('following_id', $bob->id)
                ->count()
        );
    }

    public function test_self_follow_is_blocked_with_422(): void
    {
        $alice = User::factory()->create(['username' => 'alice']);

        $response = $this->actingAs($alice)->postJson('/users/alice/follow');

        $response->assertStatus(422);
        $response->assertJson(['message' => 'You cannot follow yourself.']);
        $this->assertSame(
            0,
            Follow::where('follower_id', $alice->id)
                ->where('following_id', $alice->id)
                ->count()
        );
    }

    public function test_follow_unknown_user_returns_404(): void
    {
        $alice = User::factory()->create();

        $response = $this->actingAs($alice)->postJson('/users/nobody/follow');

        $response->assertStatus(404);
    }

    public function test_unauthenticated_follow_returns_401(): void
    {
        User::factory()->create(['username' => 'bob']);

        $response = $this->postJson('/users/bob/follow');

        $response->assertStatus(401);
    }

    public function test_user_can_unfollow(): void
    {
        $alice = User::factory()->create(['username' => 'alice']);
        $bob = User::factory()->create(['username' => 'bob']);
        Follow::create(['follower_id' => $alice->id, 'following_id' => $bob->id]);

        $response = $this->actingAs($alice)->deleteJson('/users/bob/follow');

        $response->assertOk();
        $response->assertJson(['message' => 'Unfollowed bob.']);
        $this->assertDatabaseMissing('follows', [
            'follower_id' => $alice->id,
            'following_id' => $bob->id,
        ]);
    }

    public function test_unfollow_is_idempotent(): void
    {
        $alice = User::factory()->create(['username' => 'alice']);
        $bob = User::factory()->create(['username' => 'bob']);

        // Unfollow without first following — should still return 200.
        $this->actingAs($alice)->deleteJson('/users/bob/follow')->assertOk();
        // And again.
        $this->actingAs($alice)->deleteJson('/users/bob/follow')->assertOk();
    }

    public function test_unfollow_unknown_user_returns_404(): void
    {
        $alice = User::factory()->create();

        $response = $this->actingAs($alice)->deleteJson('/users/nobody/follow');

        $response->assertStatus(404);
    }

    public function test_follower_count_increments_after_follow(): void
    {
        $alice = User::factory()->create(['username' => 'alice']);
        $bob = User::factory()->create(['username' => 'bob']);

        // Auth-wall unification (2026-04-28): /users/{username} is now
        // auth:sanctum-gated. Reads run as alice; the count reflects bob's
        // actual follower count regardless of who is reading.
        $this->actingAs($alice)->getJson('/users/bob')->assertJsonPath('data.follower_count', 0);

        $this->actingAs($alice)->postJson('/users/bob/follow')->assertOk();

        $this->actingAs($alice)->getJson('/users/bob')->assertJsonPath('data.follower_count', 1);
    }

    public function test_following_count_increments_after_follow(): void
    {
        $alice = User::factory()->create(['username' => 'alice']);
        $bob = User::factory()->create(['username' => 'bob']);

        $this->actingAs($alice)->getJson('/users/alice')->assertJsonPath('data.following_count', 0);

        $this->actingAs($alice)->postJson('/users/bob/follow')->assertOk();

        $this->actingAs($alice)->getJson('/users/alice')->assertJsonPath('data.following_count', 1);
    }
}
