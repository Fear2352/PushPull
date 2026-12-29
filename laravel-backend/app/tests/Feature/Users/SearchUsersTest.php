<?php

namespace Tests\Feature\Users;

use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Tests\TestCase;

/**
 * Tests for `GET /users?search=`.
 *
 * Authenticated endpoint (auth-wall unification, 2026-04-28). Uses
 * Postgres `ilike` for case-insensitive partial matching against
 * `username`. Returns paginated `UserProfileResource` collection with
 * counts. The route requires the `search` param via `SearchUsersRequest`
 * validation.
 */
class SearchUsersTest extends TestCase
{
    use RefreshDatabase;

    protected function setUp(): void
    {
        parent::setUp();
        // Auth-wall unification (2026-04-28): /users?search= is auth:sanctum-gated.
        $this->actingAs(User::factory()->create());
    }

    public function test_search_returns_users_matching_username(): void
    {
        User::factory()->create(['username' => 'alice']);
        User::factory()->create(['username' => 'alicia']);
        User::factory()->create(['username' => 'bob']);

        $response = $this->getJson('/users?search=ali');

        $response->assertOk();
        $response->assertJsonCount(2, 'data');
        $usernames = collect($response->json('data'))->pluck('username')->all();
        $this->assertContains('alice', $usernames);
        $this->assertContains('alicia', $usernames);
        $this->assertNotContains('bob', $usernames);
    }

    public function test_search_is_case_insensitive(): void
    {
        User::factory()->create(['username' => 'AliceMcGee']);

        $response = $this->getJson('/users?search=alice');

        $response->assertOk();
        $response->assertJsonCount(1, 'data');
        $response->assertJsonPath('data.0.username', 'AliceMcGee');
    }

    public function test_empty_result_when_no_match(): void
    {
        User::factory()->create(['username' => 'alice']);

        $response = $this->getJson('/users?search=zzz');

        $response->assertOk();
        $response->assertJsonCount(0, 'data');
        $response->assertJsonPath('meta.total', 0);
    }

    public function test_results_paginate(): void
    {
        for ($i = 1; $i <= 25; $i++) {
            User::factory()->create(['username' => 'user' . str_pad((string) $i, 2, '0', STR_PAD_LEFT)]);
        }

        $response = $this->getJson('/users?search=user&per_page=10');

        $response->assertOk();
        $response->assertJsonCount(10, 'data');
        $response->assertJsonPath('meta.total', 25);
        $response->assertJsonPath('meta.per_page', 10);
    }

    public function test_per_page_above_100_returns_422(): void
    {
        // SearchUsersRequest enforces `per_page` max:100 via validation,
        // so values above 100 are rejected with a clean validation error
        // (NOT silently capped — see FollowListTest where the controller
        // does cap silently because the route has no FormRequest).
        User::factory()->create(['username' => 'alice']);

        $response = $this->getJson('/users?search=ali&per_page=999');

        $response->assertStatus(422);
        $response->assertJsonValidationErrors(['per_page']);
    }

    public function test_search_unauthenticated_returns_401(): void
    {
        // Auth-wall unification (2026-04-28): /users?search= is auth:sanctum-gated.
        User::factory()->create(['username' => 'alice']);

        \Auth::logout();
        $this->getJson('/users?search=alice')->assertStatus(401);
    }

    public function test_missing_search_param_returns_validation_error(): void
    {
        $response = $this->getJson('/users');

        $response->assertStatus(422);
        $response->assertJsonValidationErrors(['search']);
    }

    public function test_results_include_counts_in_user_profile_resource(): void
    {
        User::factory()->create(['username' => 'alice']);

        $response = $this->getJson('/users?search=alice');

        $response->assertOk();
        $response->assertJsonStructure([
            'data' => [
                '*' => [
                    'id',
                    'username',
                    'bio',
                    'created_at',
                    'follower_count',
                    'following_count',
                ],
            ],
        ]);
    }
}
