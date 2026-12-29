<?php

namespace Tests\Feature\Auth;

use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Tests\TestCase;

class UpdateProfileTest extends TestCase
{
    use RefreshDatabase;

    public function test_authenticated_verified_user_can_update_bio(): void
    {
        $user = User::factory()->create(['bio' => null]);

        $response = $this->actingAs($user)->putJson('/auth/user', [
            'bio' => 'Powerlifter, dog dad, into hypertrophy programming.',
        ]);

        $response->assertOk();
        $response->assertJsonPath('data.bio', 'Powerlifter, dog dad, into hypertrophy programming.');
        $this->assertSame(
            'Powerlifter, dog dad, into hypertrophy programming.',
            $user->fresh()->bio
        );
    }

    public function test_user_can_clear_bio_with_null(): void
    {
        $user = User::factory()->create(['bio' => 'old bio']);

        $response = $this->actingAs($user)->putJson('/auth/user', [
            'bio' => null,
        ]);

        $response->assertOk();
        $response->assertJsonPath('data.bio', null);
        $this->assertNull($user->fresh()->bio);
    }

    public function test_user_can_clear_bio_with_empty_string(): void
    {
        $user = User::factory()->create(['bio' => 'old bio']);

        $response = $this->actingAs($user)->putJson('/auth/user', [
            'bio' => '',
        ]);

        $response->assertOk();
        $this->assertSame('', $user->fresh()->bio ?? '');
    }

    public function test_bio_is_validated_max_500_chars(): void
    {
        $user = User::factory()->create();

        $response = $this->actingAs($user)->putJson('/auth/user', [
            'bio' => str_repeat('a', 501),
        ]);

        $response->assertStatus(422);
        $response->assertJsonValidationErrors(['bio']);
    }

    public function test_bio_must_be_string(): void
    {
        $user = User::factory()->create();

        $response = $this->actingAs($user)->putJson('/auth/user', [
            'bio' => ['not', 'a', 'string'],
        ]);

        $response->assertStatus(422);
        $response->assertJsonValidationErrors(['bio']);
    }

    public function test_unauthenticated_request_is_rejected(): void
    {
        $response = $this->putJson('/auth/user', [
            'bio' => 'hello',
        ]);

        $response->assertStatus(401);
    }

    public function test_unverified_user_is_rejected(): void
    {
        $user = User::factory()->unverified()->create();

        $response = $this->actingAs($user)->putJson('/auth/user', [
            'bio' => 'hello',
        ]);

        $response->assertStatus(403);
    }

    public function test_username_and_email_cannot_be_updated_via_this_endpoint(): void
    {
        $user = User::factory()->create([
            'username' => 'original_username',
            'email' => 'original@example.com',
        ]);

        $this->actingAs($user)->putJson('/auth/user', [
            'username' => 'hacker',
            'email' => 'hacker@example.com',
            'bio' => 'still works',
        ])->assertOk();

        $fresh = $user->fresh();
        $this->assertSame('original_username', $fresh->username);
        $this->assertSame('original@example.com', $fresh->email);
        $this->assertSame('still works', $fresh->bio);
    }
}
