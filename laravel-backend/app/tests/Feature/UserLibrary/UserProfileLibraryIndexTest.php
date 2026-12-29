<?php

namespace Tests\Feature\UserLibrary;

use App\Models\Muscle;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Tests\Concerns\CreatesAssets;
use Tests\TestCase;

/**
 * Feature coverage for `GET /users/{username}/library` — the
 * creator-scoped unified library feed introduced by the library +
 * filter rework (Phase G, 2026-04-24).
 *
 * Auth-wall unification (2026-04-28): the route is now
 * `auth:sanctum`-gated. The "non-owner viewer" case is exercised
 * with an authenticated stranger (bob) instead of an anonymous
 * caller. The viewer-vs-profile access control invariants are
 * unchanged — the service is still the sole line of defense
 * against private/hidden row leakage; the auth gate just guarantees
 * a viewer identity to compare against the profile user.
 *
 * # Access control — the dual-check suite
 *
 *   - Auth viewer ≠ profile user: private never leaks, hidden never
 *     leaks, `?visibility=private` + `?is_library=all` silently
 *     normalised to public + library.
 *   - Auth viewer == profile user: unlocks — honours query overrides,
 *     can see own private + hidden rows.
 */
class UserProfileLibraryIndexTest extends TestCase
{
    use RefreshDatabase, CreatesAssets;

    /** Default authenticated stranger applied via setUp (auth-wall). */
    protected User $stranger;

    protected function setUp(): void
    {
        parent::setUp();
        $this->seedLookups();
        $this->stranger = User::factory()->create();
        $this->actingAs($this->stranger);
    }

    private function url(User $profile, string $query = ''): string
    {
        $base = "/users/{$profile->username}/library";
        return $query === '' ? $base : "{$base}?{$query}";
    }

    // ── envelope + baseline ────────────────────────────────────────────

    public function test_populated_list_exposes_data_links_meta_envelope(): void
    {
        $alice = User::factory()->create();
        $this->makeExercise($alice, 'public', true, 'Bench');

        $response = $this->getJson($this->url($alice));
        $response->assertOk();

        $response->assertJsonStructure([
            'data' => ['*' => ['type', 'data' => ['id']]],
            'links' => ['first', 'last', 'prev', 'next'],
            'meta' => ['current_page', 'from', 'last_page', 'path', 'per_page', 'to', 'total'],
        ]);

        $this->assertArrayNotHasKey('current_page', $response->json());
        $this->assertArrayNotHasKey('last_page', $response->json());
    }

    public function test_empty_profile_library_still_exposes_envelope(): void
    {
        $alice = User::factory()->create();

        $response = $this->getJson($this->url($alice));
        $response->assertOk();
        $this->assertSame([], $response->json('data'));
        $this->assertSame(0, $response->json('meta.total'));
    }

    public function test_unknown_username_returns_404(): void
    {
        $this->getJson('/users/does-not-exist-xyz/library')->assertStatus(404);
    }

    public function test_happy_path_returns_all_four_types_for_profile_user(): void
    {
        $alice = User::factory()->create();
        $this->makeExercise($alice, 'public', true, 'Bench');
        $this->makeBundle($alice, 'public', true, 'Push Bundle');
        $this->makeWorkout($alice, 'public', true, 'Push Workout');
        $this->makeProgram($alice, 'public', true, 'PPL');

        $response = $this->getJson($this->url($alice));
        $response->assertOk();
        $this->assertSame(4, $response->json('meta.total'));
        $types = collect($response->json('data'))->pluck('type')->all();
        $this->assertContains('exercise', $types);
        $this->assertContains('bundle', $types);
        $this->assertContains('workout', $types);
        $this->assertContains('program', $types);
    }

    // ── auth-wall ───────────────────────────────────────────────────────

    public function test_unauthenticated_request_returns_401(): void
    {
        // Auth-wall unification (2026-04-28): the route is auth:sanctum-gated.
        $alice = User::factory()->create();
        $this->makeExercise($alice, 'public', true, 'Bench');

        \Auth::logout();
        $this->getJson($this->url($alice))->assertStatus(401);
    }

    public function test_authenticated_stranger_sees_public_library_rows(): void
    {
        $alice = User::factory()->create();
        $this->makeExercise($alice, 'public', true, 'Bench');
        $this->makeExercise($alice, 'public', true, 'Squat');

        $response = $this->getJson($this->url($alice));
        $response->assertOk();
        $this->assertSame(2, $response->json('meta.total'));
    }

    // ── ACCESS CONTROL — viewer != profile user ────────────────────────
    // Each test below constructs a situation where a malicious / naive
    // viewer explicitly tries to pull non-public / non-library data
    // from another user's library. The service must silently drop the
    // override and return only the safe set.

    public function test_nonowner_never_sees_profile_user_private_rows(): void
    {
        $alice = User::factory()->create();
        $this->makeExercise($alice, 'public', true, 'Public Row');
        $this->makeExercise($alice, 'private', true, 'Private Row');

        // Auth viewer, different user (the default $stranger from setUp).
        $response = $this->getJson($this->url($alice));
        $names = collect($response->json('data'))->pluck('data.name')->all();
        $this->assertSame(['Public Row'], $names);

        // Explicit second viewer for parity.
        $bob = User::factory()->create();
        $authed = $this->actingAs($bob)->getJson($this->url($alice));
        $names = collect($authed->json('data'))->pluck('data.name')->all();
        $this->assertSame(['Public Row'], $names);
    }

    public function test_nonowner_visibility_private_override_is_silently_ignored(): void
    {
        // Query string tampering — viewer ≠ owner explicitly asks for
        // private rows. Service MUST force visibility=public.
        $alice = User::factory()->create();
        $this->makeExercise($alice, 'public', true, 'Public Row');
        $this->makeExercise($alice, 'private', true, 'Private Row');
        $bob = User::factory()->create();

        $response = $this->actingAs($bob)
            ->getJson($this->url($alice, 'visibility=private'));
        $response->assertOk();
        // The malicious override should NOT unlock the private row —
        // it silently becomes `visibility=public`.
        $names = collect($response->json('data'))->pluck('data.name')->all();
        $this->assertSame(['Public Row'], $names);
    }

    public function test_nonowner_is_library_false_override_is_silently_ignored(): void
    {
        $alice = User::factory()->create();
        $this->makeExercise($alice, 'public', true, 'Library Row');
        $this->makeExercise($alice, 'public', false, 'Hidden Row');
        $bob = User::factory()->create();

        $response = $this->actingAs($bob)
            ->getJson($this->url($alice, 'is_library=false'));
        $response->assertOk();
        // `?is_library=false` silently normalised to `true` — hidden
        // rows never visible to non-owners.
        $names = collect($response->json('data'))->pluck('data.name')->all();
        $this->assertSame(['Library Row'], $names);
    }

    public function test_nonowner_is_library_all_override_is_silently_ignored(): void
    {
        $alice = User::factory()->create();
        $this->makeExercise($alice, 'public', true, 'Library Row');
        $this->makeExercise($alice, 'public', false, 'Hidden Row');
        $bob = User::factory()->create();

        $response = $this->actingAs($bob)
            ->getJson($this->url($alice, 'is_library=all'));
        $response->assertOk();
        // `?is_library=all` silently normalised to `true` — only
        // library+public returned.
        $names = collect($response->json('data'))->pluck('data.name')->all();
        $this->assertSame(['Library Row'], $names);
    }

    public function test_stranger_visibility_private_override_is_silently_ignored(): void
    {
        // Same attack vector executed by the default authenticated $stranger
        // (auth-wall unification removed the unauthenticated variant — every
        // caller now has an identity, the access-control invariant is the
        // same: non-owner cannot unlock).
        $alice = User::factory()->create();
        $this->makeExercise($alice, 'public', true, 'Public Row');
        $this->makeExercise($alice, 'private', true, 'Private Row');

        $response = $this->getJson($this->url($alice, 'visibility=private'));
        $response->assertOk();
        $names = collect($response->json('data'))->pluck('data.name')->all();
        $this->assertSame(['Public Row'], $names);
    }

    public function test_nonowner_combined_overrides_are_all_silently_ignored(): void
    {
        // Belt-and-suspenders: kitchen-sink malicious query — none of
        // the tampered values should leak anything.
        $alice = User::factory()->create();
        $this->makeExercise($alice, 'public', true, 'Public Library');
        $this->makeExercise($alice, 'public', false, 'Public Hidden');
        $this->makeExercise($alice, 'private', true, 'Private Library');
        $this->makeExercise($alice, 'private', false, 'Private Hidden');
        $this->makeExercise($alice, 'unlisted', true, 'Unlisted Library');

        $bob = User::factory()->create();
        $response = $this->actingAs($bob)
            ->getJson($this->url($alice, 'visibility=private&is_library=all'));
        $response->assertOk();
        $names = collect($response->json('data'))->pluck('data.name')->all();
        $this->assertSame(['Public Library'], $names);
    }

    public function test_nonowner_does_not_see_unlisted_rows_in_listing(): void
    {
        // Unlisted is "not listed in discovery surfaces" — a listing
        // endpoint should not include them for non-owners.
        $alice = User::factory()->create();
        $this->makeExercise($alice, 'public', true, 'Public Row');
        $this->makeExercise($alice, 'unlisted', true, 'Unlisted Row');
        $bob = User::factory()->create();

        $response = $this->actingAs($bob)->getJson($this->url($alice));
        $names = collect($response->json('data'))->pluck('data.name')->all();
        $this->assertSame(['Public Row'], $names);
    }

    public function test_nonowner_does_not_see_other_users_rows_mixed_in(): void
    {
        // Even though Bob is logged in and has his own public rows,
        // asking for /users/alice/library must NOT return Bob's rows.
        $alice = User::factory()->create();
        $bob = User::factory()->create();
        $this->makeExercise($alice, 'public', true, 'Alice Exercise');
        $this->makeExercise($bob, 'public', true, 'Bob Exercise');

        $response = $this->actingAs($bob)->getJson($this->url($alice));
        $response->assertOk();
        $names = collect($response->json('data'))->pluck('data.name')->all();
        $this->assertSame(['Alice Exercise'], $names);
    }

    // ── OWN PROFILE — unlocks ──────────────────────────────────────────

    public function test_owner_sees_own_private_rows_by_default(): void
    {
        $alice = User::factory()->create();
        $this->makeExercise($alice, 'public', true, 'Public');
        $this->makeExercise($alice, 'private', true, 'Private');
        $this->makeExercise($alice, 'unlisted', true, 'Unlisted');

        $response = $this->actingAs($alice)->getJson($this->url($alice));
        $response->assertOk();
        $names = collect($response->json('data'))->pluck('data.name')->sort()->values()->all();
        $this->assertSame(['Private', 'Public', 'Unlisted'], $names);
    }

    public function test_owner_can_narrow_by_visibility_private(): void
    {
        $alice = User::factory()->create();
        $this->makeExercise($alice, 'public', true, 'Public');
        $this->makeExercise($alice, 'private', true, 'Private');

        $response = $this->actingAs($alice)
            ->getJson($this->url($alice, 'visibility=private'));
        $names = collect($response->json('data'))->pluck('data.name')->all();
        $this->assertSame(['Private'], $names);
    }

    public function test_owner_is_library_false_returns_hidden_rows(): void
    {
        $alice = User::factory()->create();
        $this->makeExercise($alice, 'public', true, 'Library');
        $this->makeExercise($alice, 'public', false, 'Hidden');

        $response = $this->actingAs($alice)
            ->getJson($this->url($alice, 'is_library=false'));
        $names = collect($response->json('data'))->pluck('data.name')->all();
        $this->assertSame(['Hidden'], $names);
    }

    public function test_owner_is_library_all_returns_both_library_and_hidden(): void
    {
        $alice = User::factory()->create();
        $this->makeExercise($alice, 'public', true, 'Library');
        $this->makeExercise($alice, 'public', false, 'Hidden');

        $response = $this->actingAs($alice)
            ->getJson($this->url($alice, 'is_library=all'));
        $this->assertSame(2, $response->json('meta.total'));
    }

    // ── filter coverage ────────────────────────────────────────────────

    public function test_types_filter_narrows_to_subset(): void
    {
        $alice = User::factory()->create();
        $this->makeExercise($alice, 'public', true, 'Bench');
        $this->makeBundle($alice, 'public', true, 'Push Bundle');
        $this->makeWorkout($alice, 'public', true, 'Push Workout');

        $response = $this->getJson($this->url($alice, 'types=bundle,workout'));
        $response->assertOk();
        $this->assertSame(2, $response->json('meta.total'));
        $types = collect($response->json('data'))->pluck('type')->unique()->sort()->values()->all();
        $this->assertSame(['bundle', 'workout'], $types);
    }

    public function test_search_matches_fts(): void
    {
        $alice = User::factory()->create();
        $this->makeExercise($alice, 'public', true, 'Bench Press');
        $this->makeExercise($alice, 'public', true, 'Overhead Press');
        $this->makeExercise($alice, 'public', true, 'Squat');

        $response = $this->getJson($this->url($alice, 'search=press'));
        $this->assertCount(2, $response->json('data'));
    }

    public function test_default_sort_is_newest(): void
    {
        $alice = User::factory()->create();
        $a = $this->makeExercise($alice, 'public', true, 'Alpha');
        $b = $this->makeExercise($alice, 'public', true, 'Bravo');
        $c = $this->makeExercise($alice, 'public', true, 'Charlie');
        $a->forceFill(['created_at' => now()->subDays(3)])->save();
        $b->forceFill(['created_at' => now()->subDays(2)])->save();
        $c->forceFill(['created_at' => now()->subDays(1)])->save();

        $response = $this->getJson($this->url($alice));
        $this->assertSame(
            ['Charlie', 'Bravo', 'Alpha'],
            collect($response->json('data'))->pluck('data.name')->all(),
        );
    }

    public function test_sort_alphabetical(): void
    {
        $alice = User::factory()->create();
        $this->makeExercise($alice, 'public', true, 'Zulu');
        $this->makeExercise($alice, 'public', true, 'Alpha');
        $this->makeExercise($alice, 'public', true, 'Mike');

        $response = $this->getJson($this->url($alice, 'sort=alphabetical'));
        $this->assertSame(
            ['Alpha', 'Mike', 'Zulu'],
            collect($response->json('data'))->pluck('data.name')->all(),
        );
    }

    public function test_sort_most_starred(): void
    {
        $alice = User::factory()->create();
        $bob = User::factory()->create();
        $carol = User::factory()->create();

        $a = $this->makeExercise($alice, 'public', true, 'Alpha');
        $b = $this->makeExercise($alice, 'public', true, 'Bravo');
        $c = $this->makeExercise($alice, 'public', true, 'Charlie');
        $b->stars()->create(['user_id' => $bob->id]);
        $b->stars()->create(['user_id' => $carol->id]);
        $c->stars()->create(['user_id' => $bob->id]);

        $response = $this->getJson($this->url($alice, 'sort=most_starred'));
        $this->assertSame(
            ['Bravo', 'Charlie', 'Alpha'],
            collect($response->json('data'))->pluck('data.name')->all(),
        );
    }

    public function test_sort_relevance_without_search_falls_back_to_newest(): void
    {
        $alice = User::factory()->create();
        $a = $this->makeExercise($alice, 'public', true, 'Alpha');
        $b = $this->makeExercise($alice, 'public', true, 'Bravo');
        $a->forceFill(['created_at' => now()->subDays(5)])->save();
        $b->forceFill(['created_at' => now()->subHour()])->save();

        $response = $this->getJson($this->url($alice, 'sort=relevance'));
        $this->assertSame(
            ['Bravo', 'Alpha'],
            collect($response->json('data'))->pluck('data.name')->all(),
        );
    }

    public function test_is_forked_filter(): void
    {
        $alice = User::factory()->create();
        $this->makeExercise($alice, 'public', true, 'Original Move');
        $forked = $this->makeExercise($alice, 'public', true, 'Copy Of Squat');
        $forked->forceFill(['is_forked' => true])->save();

        $originals = $this->getJson($this->url($alice, 'is_forked=false'));
        $this->assertSame(['Original Move'], collect($originals->json('data'))->pluck('data.name')->all());

        $forks = $this->getJson($this->url($alice, 'is_forked=true'));
        $this->assertSame(['Copy Of Squat'], collect($forks->json('data'))->pluck('data.name')->all());
    }

    public function test_created_after_and_before_filter(): void
    {
        $alice = User::factory()->create();
        $old = $this->makeExercise($alice, 'public', true, 'Old');
        $mid = $this->makeExercise($alice, 'public', true, 'Mid');
        $recent = $this->makeExercise($alice, 'public', true, 'Recent');
        $old->forceFill(['created_at' => '2026-01-01 00:00:00'])->save();
        $mid->forceFill(['created_at' => '2026-02-15 00:00:00'])->save();
        $recent->forceFill(['created_at' => '2026-04-01 00:00:00'])->save();

        $response = $this->getJson(
            $this->url($alice, 'created_after=2026-02-01&created_before=2026-03-01'),
        );
        $this->assertSame(['Mid'], collect($response->json('data'))->pluck('data.name')->all());
    }

    public function test_exercise_muscles_filter_with_group_fanout(): void
    {
        $alice = User::factory()->create();
        $bench = $this->makeExercise($alice, 'public', true, 'Bench');
        $squat = $this->makeExercise($alice, 'public', true, 'Squat');

        $chestMuscle = Muscle::where('name', 'Upper chest')->firstOrFail();
        $legMuscle = Muscle::where('name', '!=', $chestMuscle->name)
            ->whereHas('muscleGroup', fn ($q) => $q->where('name', '!=', 'Chest'))
            ->firstOrFail();
        $categoryId = \App\Models\Category::value('id');
        \App\Models\ExerciseMuscle::create([
            'exercise_id' => $bench->id,
            'muscle_id' => $chestMuscle->id,
            'category_id' => $categoryId,
        ]);
        \App\Models\ExerciseMuscle::create([
            'exercise_id' => $squat->id,
            'muscle_id' => $legMuscle->id,
            'category_id' => $categoryId,
        ]);

        $response = $this->getJson(
            $this->url($alice, 'types=exercise&exercise_muscles=chest'),
        );
        $this->assertSame(['Bench'], collect($response->json('data'))->pluck('data.name')->all());
    }

    public function test_combined_filters_intersection(): void
    {
        $alice = User::factory()->create();
        $this->makeExercise($alice, 'public', true, 'Public Exercise');
        $this->makeBundle($alice, 'public', true, 'Public Bundle');
        $this->makeWorkout($alice, 'public', true, 'Public Workout');
        $this->makeExercise($alice, 'public', true, 'Other Exercise');

        $response = $this->actingAs($alice)->getJson(
            $this->url($alice, 'types=exercise,workout&visibility=public'),
        );
        $names = collect($response->json('data'))->pluck('data.name')->sort()->values()->all();
        $this->assertSame(['Other Exercise', 'Public Exercise', 'Public Workout'], $names);
    }

    // ── pagination ─────────────────────────────────────────────────────

    public function test_per_page_and_page_offset(): void
    {
        $alice = User::factory()->create();
        for ($i = 0; $i < 5; $i++) {
            $this->makeExercise($alice, 'public', true, "Ex {$i}");
        }

        $p1 = $this->getJson($this->url($alice, 'per_page=2'));
        $this->assertSame(2, count($p1->json('data')));
        $this->assertSame(3, $p1->json('meta.last_page'));

        $p2 = $this->getJson($this->url($alice, 'per_page=2&page=2'));
        $this->assertSame(2, $p2->json('meta.current_page'));

        $p3 = $this->getJson($this->url($alice, 'per_page=2&page=3'));
        $this->assertSame(1, count($p3->json('data')));
    }

    public function test_per_page_above_100_returns_422(): void
    {
        $alice = User::factory()->create();
        $this->getJson($this->url($alice, 'per_page=200'))
            ->assertStatus(422)
            ->assertJsonValidationErrors('per_page');
    }

    // ── validation (strict) ────────────────────────────────────────────

    public function test_invalid_visibility_returns_422(): void
    {
        $alice = User::factory()->create();
        $this->getJson($this->url($alice, 'visibility=fictional'))
            ->assertStatus(422)
            ->assertJsonValidationErrors('visibility');
    }

    public function test_invalid_is_library_returns_422(): void
    {
        $alice = User::factory()->create();
        $this->getJson($this->url($alice, 'is_library=maybe'))
            ->assertStatus(422)
            ->assertJsonValidationErrors('is_library');
    }

    public function test_invalid_sort_returns_422(): void
    {
        $alice = User::factory()->create();
        $this->getJson($this->url($alice, 'sort=fictional'))
            ->assertStatus(422)
            ->assertJsonValidationErrors('sort');
    }
}
