<?php

namespace Tests\Feature\Follows;

use App\Models\Follow;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Tests\TestCase;

/**
 * Tests for `GET /users/{username}/followers` and `/following`.
 *
 * Auth-wall unification (2026-04-28): both routes are now `auth:sanctum`-gated.
 * They are offset-paginated, sorted by username, and respect a `?per_page=`
 * query param capped at 100. Each row carries an `is_following` boolean
 * scoped to the auth viewer.
 */
class FollowListTest extends TestCase
{
    use RefreshDatabase;

    protected function setUp(): void
    {
        parent::setUp();
        // Auth-wall unification (2026-04-28): default authenticated viewer.
        // Tests that need a specific viewer call actingAs() themselves.
        $this->actingAs(User::factory()->create());
    }

    public function test_followers_list_returns_users_who_follow_target(): void
    {
        $alice = User::factory()->create(['username' => 'alice']);
        $bob = User::factory()->create(['username' => 'bob']);
        $carol = User::factory()->create(['username' => 'carol']);
        $target = User::factory()->create(['username' => 'target']);

        Follow::create(['follower_id' => $alice->id, 'following_id' => $target->id]);
        Follow::create(['follower_id' => $bob->id, 'following_id' => $target->id]);
        Follow::create(['follower_id' => $carol->id, 'following_id' => $target->id]);
        // A follow that goes the OTHER way — should not appear in target's followers.
        Follow::create(['follower_id' => $target->id, 'following_id' => $alice->id]);

        $response = $this->getJson('/users/target/followers');

        $response->assertOk();
        $response->assertJsonCount(3, 'data');
        $response->assertJsonPath('meta.total', 3);
    }

    public function test_following_list_returns_users_target_follows(): void
    {
        $alice = User::factory()->create(['username' => 'alice']);
        $bob = User::factory()->create(['username' => 'bob']);
        $target = User::factory()->create(['username' => 'target']);

        Follow::create(['follower_id' => $target->id, 'following_id' => $alice->id]);
        Follow::create(['follower_id' => $target->id, 'following_id' => $bob->id]);
        // Reverse direction — must NOT appear in /following.
        Follow::create(['follower_id' => $alice->id, 'following_id' => $target->id]);

        $response = $this->getJson('/users/target/following');

        $response->assertOk();
        $response->assertJsonCount(2, 'data');
    }

    public function test_followers_list_unauthenticated_returns_401(): void
    {
        // Auth-wall unification (2026-04-28).
        User::factory()->create(['username' => 'target']);

        \Auth::logout();
        $this->getJson('/users/target/followers')->assertStatus(401);
    }

    public function test_following_list_unauthenticated_returns_401(): void
    {
        // Auth-wall unification (2026-04-28).
        User::factory()->create(['username' => 'target']);

        \Auth::logout();
        $this->getJson('/users/target/following')->assertStatus(401);
    }

    public function test_followers_list_is_empty_when_no_followers(): void
    {
        User::factory()->create(['username' => 'lonely']);

        $response = $this->getJson('/users/lonely/followers');

        $response->assertOk();
        $response->assertJsonCount(0, 'data');
        $response->assertJsonPath('meta.total', 0);
    }

    public function test_followers_list_paginates(): void
    {
        $target = User::factory()->create(['username' => 'target']);
        // Create 25 followers.
        for ($i = 1; $i <= 25; $i++) {
            $follower = User::factory()->create(['username' => 'user' . str_pad((string) $i, 2, '0', STR_PAD_LEFT)]);
            Follow::create(['follower_id' => $follower->id, 'following_id' => $target->id]);
        }

        $page1 = $this->getJson('/users/target/followers?per_page=10');
        $page1->assertOk();
        $page1->assertJsonCount(10, 'data');
        $page1->assertJsonPath('meta.total', 25);
        $page1->assertJsonPath('meta.per_page', 10);

        $page3 = $this->getJson('/users/target/followers?per_page=10&page=3');
        $page3->assertOk();
        $page3->assertJsonCount(5, 'data'); // 25 - 20 = 5 on the last page
    }

    public function test_per_page_is_capped_at_100(): void
    {
        User::factory()->create(['username' => 'target']);

        // Request 999 per page — server should cap at 100.
        $response = $this->getJson('/users/target/followers?per_page=999');

        $response->assertOk();
        $response->assertJsonPath('meta.per_page', 100);
    }

    public function test_followers_unknown_user_returns_404(): void
    {
        $response = $this->getJson('/users/nobody/followers');

        $response->assertStatus(404);
    }

    public function test_following_unknown_user_returns_404(): void
    {
        $response = $this->getJson('/users/nobody/following');

        $response->assertStatus(404);
    }

    /**
     * Phase 65 (MT-172): each row in followers / following must surface the
     * auth viewer's per-row follow relationship as `is_following`. Pre-fix
     * the frontend hardcoded `currentlyFollowing=false` for every row
     * because the list endpoints did not expose this state — the click
     * always POSTed an idempotent re-follow.
     */
    public function test_following_list_includes_is_following_flag_for_authed_viewer(): void
    {
        $viewer = User::factory()->create(['username' => 'viewer']);
        $alice = User::factory()->create(['username' => 'alice']);
        $bob = User::factory()->create(['username' => 'bob']);
        $carol = User::factory()->create(['username' => 'carol']);

        // Viewer follows alice + bob, NOT carol. The `viewer` user follows
        // alice, bob, AND carol — so /users/viewer/following lists all
        // three. The is_following flag reflects whether the AUTH VIEWER
        // (not the target user) follows each row.
        Follow::create(['follower_id' => $viewer->id, 'following_id' => $alice->id]);
        Follow::create(['follower_id' => $viewer->id, 'following_id' => $bob->id]);
        Follow::create(['follower_id' => $viewer->id, 'following_id' => $carol->id]);

        // Now reset viewer's own follows so we can isolate is_following on
        // a third user's list. viewer is the auth user; viewer follows
        // alice + bob (not carol).
        Follow::where('follower_id', $viewer->id)->where('following_id', $carol->id)->delete();

        // viewer also needs to be able to fetch /users/viewer/following
        // — it lists alice + bob (the two viewer follows). is_following
        // should be true for both because viewer = auth viewer = follower.
        $response = $this->actingAs($viewer)->getJson('/users/viewer/following');

        $response->assertOk();
        $response->assertJsonCount(2, 'data');
        $response->assertJsonPath('data.0.username', 'alice');
        $response->assertJsonPath('data.0.is_following', true);
        $response->assertJsonPath('data.1.username', 'bob');
        $response->assertJsonPath('data.1.is_following', true);
    }

    public function test_followers_list_includes_is_following_flag_for_authed_viewer(): void
    {
        $viewer = User::factory()->create(['username' => 'viewer']);
        $alice = User::factory()->create(['username' => 'alice']);
        $bob = User::factory()->create(['username' => 'bob']);
        $target = User::factory()->create(['username' => 'target']);

        // Both alice + bob follow target (so they appear in target's
        // followers list). Viewer follows alice (so is_following=true on
        // alice's row) but NOT bob (so is_following=false on bob's row).
        Follow::create(['follower_id' => $alice->id, 'following_id' => $target->id]);
        Follow::create(['follower_id' => $bob->id, 'following_id' => $target->id]);
        Follow::create(['follower_id' => $viewer->id, 'following_id' => $alice->id]);

        $response = $this->actingAs($viewer)->getJson('/users/target/followers');

        $response->assertOk();
        $response->assertJsonCount(2, 'data');
        $response->assertJsonPath('data.0.username', 'alice');
        $response->assertJsonPath('data.0.is_following', true);
        $response->assertJsonPath('data.1.username', 'bob');
        $response->assertJsonPath('data.1.is_following', false);
    }

    public function test_followers_list_is_following_is_false_when_viewer_does_not_follow(): void
    {
        // Auth-wall unification (2026-04-28): every viewer is now authenticated.
        // Default $stranger from setUp does not follow alice, so is_following=false.
        $alice = User::factory()->create(['username' => 'alice']);
        $target = User::factory()->create(['username' => 'target']);
        Follow::create(['follower_id' => $alice->id, 'following_id' => $target->id]);

        $response = $this->getJson('/users/target/followers');

        $response->assertOk();
        $response->assertJsonCount(1, 'data');
        $response->assertJsonPath('data.0.username', 'alice');
        $response->assertJsonPath('data.0.is_following', false);
    }

    public function test_following_list_is_following_is_false_when_viewer_does_not_follow(): void
    {
        $alice = User::factory()->create(['username' => 'alice']);
        $target = User::factory()->create(['username' => 'target']);
        Follow::create(['follower_id' => $target->id, 'following_id' => $alice->id]);

        $response = $this->getJson('/users/target/following');

        $response->assertOk();
        $response->assertJsonCount(1, 'data');
        $response->assertJsonPath('data.0.username', 'alice');
        $response->assertJsonPath('data.0.is_following', false);
    }
}
