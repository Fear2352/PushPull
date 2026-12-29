<?php

namespace Tests\Feature;

use App\Models\Follow;
use App\Models\User;
use App\Models\UserActiveProgram;
use Illuminate\Foundation\Testing\RefreshDatabase;
use PHPUnit\Framework\Attributes\DataProvider;
use Tests\Concerns\CreatesAssets;
use Tests\TestCase;

/**
 * Phase A Phase 7 — cross-endpoint envelope contract test. Generalises
 * the four-endpoint `PaginatedEnvelopeContractTest` across every list
 * and show endpoint the frontend consumes. If any controller drifts off
 * the Laravel API Resource Collection envelope (paginated:
 * `{data, links:{first,last,prev,next}, meta:{current_page, ...}}`, show:
 * `{data: {...}}`), this suite fails loudly before a PR merges.
 *
 * Motivation: 2026-04-17 drift. See `PaginatedEnvelopeContractTest`
 * (commit `737b6a6`) for the original pin; this file is the
 * generalisation called for by Phase A Phase 7 of the testing-infra plan.
 *
 * Consolidation decision (7.3): **keep both files**. The narrow file
 * stays as the explicit regression pin for the original four endpoints;
 * this file is the broader coverage layer. Cross-linked via PHPDoc on
 * both sides so future maintainers see the pair.
 *
 * Companion: `react-frontend/app/__tests__/lib/types/*.test.ts` pins
 * the same contract on the frontend side via captured fixtures.
 */
class ApiEnvelopeContractTest extends TestCase
{
    use RefreshDatabase, CreatesAssets;

    protected function setUp(): void
    {
        parent::setUp();
        $this->seedLookups();
    }

    // ────────────────────────────────────────────────────────────────────
    // Assertion helpers
    // ────────────────────────────────────────────────────────────────────

    private function assertPaginatedEnvelope($response): void
    {
        $response->assertOk();
        $response->assertJsonStructure([
            'data',
            'links' => ['first', 'last', 'prev', 'next'],
            'meta' => ['current_page', 'from', 'last_page', 'path', 'per_page', 'to', 'total'],
        ]);

        // Flat-paginator keys must not leak to the root.
        $this->assertArrayNotHasKey('current_page', $response->json());
        $this->assertArrayNotHasKey('last_page', $response->json());
        $this->assertArrayNotHasKey('per_page', $response->json());
        $this->assertArrayNotHasKey('total', $response->json());

        // Meta pagination integers.
        $this->assertIsInt($response->json('meta.current_page'));
        $this->assertIsInt($response->json('meta.last_page'));
        $this->assertIsInt($response->json('meta.per_page'));
        $this->assertIsInt($response->json('meta.total'));

        // `meta.path` is a string URL. Pinned as string, NOT compared to a
        // literal value — a future domain rework would break a URL match
        // for the wrong reason.
        $this->assertIsString($response->json('meta.path'));
    }

    private function assertShowEnvelope($response): void
    {
        $response->assertOk();
        $response->assertJsonStructure(['data']);
        $this->assertIsArray($response->json('data'));
        // Pagination keys must NEVER appear on a single-resource payload.
        $this->assertArrayNotHasKey('meta', $response->json());
        $this->assertArrayNotHasKey('links', $response->json());
    }

    // ────────────────────────────────────────────────────────────────────
    // Data providers
    // ────────────────────────────────────────────────────────────────────

    /**
     * Authed "own" library/activity lists — URL is static, setup is a
     * closure that guarantees at least one row exists for the authed
     * user.
     */
    public static function authedOwnListProvider(): array
    {
        return [
            // Unified library — replaces the 4 per-type own-index canaries
            // (`/exercises`, `/exercise-bundles`, `/workouts`, `/programs`)
            // retired by the 2026-04-24 library + filter rework (Phase A).
            // The envelope shape is unchanged; only the URL is.
            'own library'          => ['/library',           fn (self $t, User $u) => $t->makeExercise($u, 'public')],
            'workout-logs'         => ['/workout-logs',      fn (self $t, User $u) => \App\Models\WorkoutLog::create([
                'user_id'      => $u->id,
                'performed_at' => '2026-04-10 10:00:00',
            ])],
            'active-programs'      => ['/active-programs',   function (self $t, User $u) {
                $commit = $t->makeProgramCommit($t->makeProgram($u, 'public'));
                \App\Models\ProgramDay::create([
                    'uuid'              => (string) \Illuminate\Support\Str::uuid(),
                    'program_commit_id' => $commit->id,
                    'day_index'         => 0,
                    'is_rest_day'       => false,
                ]);
                UserActiveProgram::create([
                    'user_id'           => $u->id,
                    'program_commit_id' => $commit->id,
                    'start_date'        => '2026-04-01',
                ]);
            }],
        ];
    }

    /**
     * Public user-scoped asset lists — URL depends on the profile owner,
     * setup creates an owner + resource.
     */
    public static function userScopedAssetListProvider(): array
    {
        return [
            'user library — exercise'        => ['/users/%s/library', fn (self $t, User $o) => $t->makeExercise($o, 'public')],
            'user library — exercise-bundle' => ['/users/%s/library', fn (self $t, User $o) => $t->makeBundle($o, 'public', true, 'Env User Bundle')],
            'user library — workout'         => ['/users/%s/library', fn (self $t, User $o) => $t->makeWorkout($o, 'public', true, 'Env User Workout')],
            'user library — program'         => ['/users/%s/library', fn (self $t, User $o) => $t->makeProgram($o, 'public', true, 'Env User Program')],
        ];
    }

    // ────────────────────────────────────────────────────────────────────
    // Paginated list envelope — populated + empty
    // ────────────────────────────────────────────────────────────────────

    #[DataProvider('authedOwnListProvider')]
    public function test_authed_own_list_populated_envelope(string $url, \Closure $seed): void
    {
        $alice = User::factory()->create();
        $seed($this, $alice);

        $response = $this->actingAs($alice)->getJson($url);
        $this->assertPaginatedEnvelope($response);
        $this->assertGreaterThanOrEqual(1, $response->json('meta.total'));
    }

    #[DataProvider('authedOwnListProvider')]
    public function test_authed_own_list_empty_envelope(string $url): void
    {
        // Fresh user, no seeding. Empty paths must still emit the full
        // envelope — this was the `/active-programs` drift on
        // 2026-04-17.
        $alice = User::factory()->create();

        $response = $this->actingAs($alice)->getJson($url);
        $this->assertPaginatedEnvelope($response);
        $this->assertSame([], $response->json('data'));
        $this->assertSame(0, $response->json('meta.total'));
    }

    #[DataProvider('userScopedAssetListProvider')]
    public function test_user_scoped_asset_list_populated_envelope(string $pattern, \Closure $seed): void
    {
        $owner = User::factory()->create();
        $viewer = User::factory()->create();
        $seed($this, $owner);

        $response = $this->actingAs($viewer)->getJson(sprintf($pattern, $owner->username));
        $this->assertPaginatedEnvelope($response);
        $this->assertGreaterThanOrEqual(1, $response->json('meta.total'));
    }

    #[DataProvider('userScopedAssetListProvider')]
    public function test_user_scoped_asset_list_empty_envelope(string $pattern): void
    {
        $owner = User::factory()->create();
        $viewer = User::factory()->create();

        $response = $this->actingAs($viewer)->getJson(sprintf($pattern, $owner->username));
        $this->assertPaginatedEnvelope($response);
        $this->assertSame([], $response->json('data'));
        $this->assertSame(0, $response->json('meta.total'));
    }

    // ────────────────────────────────────────────────────────────────────
    // Follow lists
    // ────────────────────────────────────────────────────────────────────

    public function test_followers_populated_envelope(): void
    {
        $alice = User::factory()->create();
        $bob = User::factory()->create();
        Follow::create(['follower_id' => $bob->id, 'following_id' => $alice->id]);

        $response = $this->actingAs($alice)->getJson('/users/' . $alice->username . '/followers');
        $this->assertPaginatedEnvelope($response);
        $this->assertSame(1, $response->json('meta.total'));

        // Follower rows are the lighter `FollowResource` shape — no
        // email, no bio. Pin the absence so any drift back to the full
        // `User` shape fails this test.
        $this->assertArrayNotHasKey('email', $response->json('data.0'));
        $this->assertArrayNotHasKey('bio', $response->json('data.0'));
    }

    public function test_followers_empty_envelope(): void
    {
        $alice = User::factory()->create();

        $response = $this->actingAs($alice)->getJson('/users/' . $alice->username . '/followers');
        $this->assertPaginatedEnvelope($response);
        $this->assertSame([], $response->json('data'));
    }

    public function test_following_populated_envelope(): void
    {
        $alice = User::factory()->create();
        $bob = User::factory()->create();
        Follow::create(['follower_id' => $alice->id, 'following_id' => $bob->id]);

        $response = $this->actingAs($alice)->getJson('/users/' . $alice->username . '/following');
        $this->assertPaginatedEnvelope($response);
        $this->assertSame(1, $response->json('meta.total'));
    }

    public function test_following_empty_envelope(): void
    {
        $alice = User::factory()->create();

        $response = $this->actingAs($alice)->getJson('/users/' . $alice->username . '/following');
        $this->assertPaginatedEnvelope($response);
        $this->assertSame([], $response->json('data'));
    }

    // ────────────────────────────────────────────────────────────────────
    // User search
    // ────────────────────────────────────────────────────────────────────

    public function test_user_search_populated_envelope(): void
    {
        $alice = User::factory()->create(['username' => 'contract_alice']);
        User::factory()->create(['username' => 'contract_bob']);

        $response = $this->actingAs($alice)->getJson('/users?search=contract_');
        $this->assertPaginatedEnvelope($response);
        $this->assertGreaterThanOrEqual(2, $response->json('meta.total'));
    }

    public function test_user_search_empty_envelope(): void
    {
        $alice = User::factory()->create();

        $response = $this->actingAs($alice)->getJson('/users?search=zzz_no_match_zzz');
        $this->assertPaginatedEnvelope($response);
        $this->assertSame([], $response->json('data'));
    }

    // ────────────────────────────────────────────────────────────────────
    // Commit lists — bundle / workout / program
    // ────────────────────────────────────────────────────────────────────

    public function test_bundle_commits_list_populated_envelope(): void
    {
        $alice = User::factory()->create();
        $bundle = $this->makeBundle($alice, 'public');
        $this->makeBundleCommit($bundle, $alice);
        $this->makeBundleCommit($bundle, $alice, 'Second commit');

        $url = '/users/' . $alice->username . '/exercise-bundles/' . $bundle->slug . '/commits';
        $response = $this->actingAs($alice)->getJson($url);
        $this->assertPaginatedEnvelope($response);
        $this->assertSame(2, $response->json('meta.total'));
        // The commit-list resource omits `exercises` because the
        // controller does not eager-load them. This pin stops the
        // drift where the list silently starts including them.
        $this->assertArrayNotHasKey('exercises', $response->json('data.0'));
    }

    public function test_bundle_commits_list_empty_envelope(): void
    {
        $alice = User::factory()->create();
        $bundle = $this->makeBundle($alice, 'public');

        $url = '/users/' . $alice->username . '/exercise-bundles/' . $bundle->slug . '/commits';
        $response = $this->actingAs($alice)->getJson($url);
        $this->assertPaginatedEnvelope($response);
        $this->assertSame([], $response->json('data'));
    }

    public function test_workout_commits_list_populated_envelope(): void
    {
        $alice = User::factory()->create();
        $workout = $this->makeWorkout($alice, 'public');
        $this->makeWorkoutCommit($workout, $alice);
        $this->makeWorkoutCommit($workout, $alice, 'Second commit');

        $url = '/users/' . $alice->username . '/workouts/' . $workout->slug . '/commits';
        $response = $this->actingAs($alice)->getJson($url);
        $this->assertPaginatedEnvelope($response);
        $this->assertSame(2, $response->json('meta.total'));
        $this->assertArrayNotHasKey('blocks', $response->json('data.0'));
    }

    public function test_workout_commits_list_empty_envelope(): void
    {
        $alice = User::factory()->create();
        $workout = $this->makeWorkout($alice, 'public');

        $url = '/users/' . $alice->username . '/workouts/' . $workout->slug . '/commits';
        $response = $this->actingAs($alice)->getJson($url);
        $this->assertPaginatedEnvelope($response);
        $this->assertSame([], $response->json('data'));
    }

    public function test_program_commits_list_populated_envelope(): void
    {
        $alice = User::factory()->create();
        $program = $this->makeProgram($alice, 'public');
        $this->makeProgramCommit($program, $alice);
        $this->makeProgramCommit($program, $alice, 'Second commit');

        $url = '/users/' . $alice->username . '/programs/' . $program->slug . '/commits';
        $response = $this->actingAs($alice)->getJson($url);
        $this->assertPaginatedEnvelope($response);
        $this->assertSame(2, $response->json('meta.total'));
        $this->assertArrayNotHasKey('days', $response->json('data.0'));
    }

    public function test_program_commits_list_empty_envelope(): void
    {
        $alice = User::factory()->create();
        $program = $this->makeProgram($alice, 'public');

        $url = '/users/' . $alice->username . '/programs/' . $program->slug . '/commits';
        $response = $this->actingAs($alice)->getJson($url);
        $this->assertPaginatedEnvelope($response);
        $this->assertSame([], $response->json('data'));
    }

    // ────────────────────────────────────────────────────────────────────
    // Show endpoints — asset + commit + active program
    // ────────────────────────────────────────────────────────────────────

    public function test_exercise_show_envelope(): void
    {
        $alice = User::factory()->create();
        $exercise = $this->makeExercise($alice, 'public');

        $url = '/users/' . $alice->username . '/exercises/' . $exercise->slug;
        $response = $this->actingAs($alice)->getJson($url);
        $this->assertShowEnvelope($response);
        $this->assertSame($exercise->slug, $response->json('data.slug'));
    }

    public function test_bundle_show_envelope(): void
    {
        $alice = User::factory()->create();
        $bundle = $this->makeBundle($alice, 'public');

        $url = '/users/' . $alice->username . '/exercise-bundles/' . $bundle->slug;
        $response = $this->actingAs($alice)->getJson($url);
        $this->assertShowEnvelope($response);
        $this->assertSame($bundle->slug, $response->json('data.slug'));
    }

    public function test_workout_show_envelope(): void
    {
        $alice = User::factory()->create();
        $workout = $this->makeWorkout($alice, 'public');
        $this->makeWorkoutCommit($workout, $alice);

        $url = '/users/' . $alice->username . '/workouts/' . $workout->slug;
        $response = $this->actingAs($alice)->getJson($url);
        $this->assertShowEnvelope($response);
        $this->assertSame($workout->slug, $response->json('data.slug'));
    }

    public function test_program_show_envelope(): void
    {
        $alice = User::factory()->create();
        $program = $this->makeProgram($alice, 'public');
        $this->makeProgramCommit($program, $alice);

        $url = '/users/' . $alice->username . '/programs/' . $program->slug;
        $response = $this->actingAs($alice)->getJson($url);
        $this->assertShowEnvelope($response);
        $this->assertSame($program->slug, $response->json('data.slug'));
    }

    public function test_bundle_commit_show_envelope(): void
    {
        $alice = User::factory()->create();
        $bundle = $this->makeBundle($alice, 'public');
        $commit = $this->makeBundleCommit($bundle, $alice);

        $url = '/users/' . $alice->username . '/exercise-bundles/' . $bundle->slug . '/commits/' . $commit->id;
        $response = $this->actingAs($alice)->getJson($url);
        $this->assertShowEnvelope($response);
        // Show eager-loads `exercises`; even when empty, the array key
        // must be present (distinguishes "loaded empty" from "not loaded").
        $this->assertIsArray($response->json('data.exercises'));
    }

    public function test_workout_commit_show_envelope(): void
    {
        $alice = User::factory()->create();
        $workout = $this->makeWorkout($alice, 'public');
        $commit = $this->makeWorkoutCommit($workout, $alice);

        $url = '/users/' . $alice->username . '/workouts/' . $workout->slug . '/commits/' . $commit->id;
        $response = $this->actingAs($alice)->getJson($url);
        $this->assertShowEnvelope($response);
        $this->assertIsArray($response->json('data.blocks'));
    }

    public function test_program_commit_show_envelope(): void
    {
        $alice = User::factory()->create();
        $program = $this->makeProgram($alice, 'public');
        $commit = $this->makeProgramCommit($program, $alice);

        $url = '/users/' . $alice->username . '/programs/' . $program->slug . '/commits/' . $commit->id;
        $response = $this->actingAs($alice)->getJson($url);
        $this->assertShowEnvelope($response);
        $this->assertIsArray($response->json('data.days'));
    }

    // ────────────────────────────────────────────────────────────────────
    // Discover — bespoke envelope:
    // `{data, next_cursor, has_more, types_included, warnings}`.
    // The richer shape relative to /feed comes from discover's
    // structured-warnings contract + types_included set (which surfaces
    // the post-validation effective filter to the frontend filter
    // panel). Pinned here AND in DiscoverTest::test_discover_response_
    // has_expected_top_level_shape; duplicating the pin is intentional
    // so this file stays the one-stop contract reference.
    // ────────────────────────────────────────────────────────────────────

    private function assertDiscoverBespokeEnvelope($response): void
    {
        $response->assertOk();
        $response->assertJsonStructure([
            'data',
            'next_cursor',
            'has_more',
            'types_included',
            'warnings',
        ]);
        $this->assertArrayNotHasKey('meta', $response->json());
        $this->assertIsBool($response->json('has_more'));
        $this->assertIsArray($response->json('types_included'));
        $this->assertIsArray($response->json('warnings'));
        $cursor = $response->json('next_cursor');
        $this->assertTrue($cursor === null || is_string($cursor));
    }

    public function test_discover_bespoke_envelope_populated(): void
    {
        $alice = User::factory()->create();
        $this->makeExercise($alice, 'public');
        $this->makeBundle($alice, 'public');

        $response = $this->actingAs($alice)->getJson('/discover?limit=20');
        $this->assertDiscoverBespokeEnvelope($response);
        $this->assertGreaterThanOrEqual(1, count($response->json('data')));

        // Per-item shape: `{type, data: {id, ...}}`. Same as
        // DiscoverTest::test_each_item_has_type_discriminator_* — kept
        // as a pin here because contract-file readers should see the
        // item shape alongside the envelope.
        $response->assertJsonStructure([
            'data' => ['*' => ['type', 'data' => ['id']]],
        ]);
    }

    public function test_discover_bespoke_envelope_empty(): void
    {
        // A search token guaranteed to match no seeded asset. The
        // envelope stays fully populated (empty data array, empty
        // warnings — or a sanitised-input warning depending on how
        // the token is normalised).
        $alice = User::factory()->create();
        $response = $this->actingAs($alice)->getJson('/discover?search=zzz_no_match_zzz&limit=20');
        $this->assertDiscoverBespokeEnvelope($response);
        $this->assertSame([], $response->json('data'));
        $this->assertFalse($response->json('has_more'));
        $this->assertNull($response->json('next_cursor'));
    }

    // ────────────────────────────────────────────────────────────────────
    // Feed — bespoke flat cursor envelope: `{data, next_cursor, has_more}`.
    // NOT the Laravel stock `meta.next_cursor` shape — keeping it flat
    // means the frontend `useCursorPagination` hook can read
    // `page.next_cursor` + `page.has_more` at root without a custom
    // adapter.
    // ────────────────────────────────────────────────────────────────────

    private function assertFeedFlatCursorEnvelope($response): void
    {
        $response->assertOk();
        $response->assertJsonStructure(['data', 'next_cursor', 'has_more']);
        // `meta` must NOT appear — that's the stock Laravel cursor
        // shape this envelope deliberately avoids.
        $this->assertArrayNotHasKey('meta', $response->json());
        $this->assertIsBool($response->json('has_more'));
        // next_cursor is nullable string.
        $cursor = $response->json('next_cursor');
        $this->assertTrue($cursor === null || is_string($cursor));
    }

    public function test_feed_cursor_envelope_empty(): void
    {
        // Fresh user following nobody — controller short-circuits and
        // emits the same flat shape with empty data.
        $alice = User::factory()->create();

        $response = $this->actingAs($alice)->getJson('/feed');
        $this->assertFeedFlatCursorEnvelope($response);
        $this->assertSame([], $response->json('data'));
        $this->assertNull($response->json('next_cursor'));
        $this->assertFalse($response->json('has_more'));
    }

    public function test_feed_cursor_envelope_populated(): void
    {
        $alice = User::factory()->create();
        $bob = User::factory()->create();
        Follow::create(['follower_id' => $alice->id, 'following_id' => $bob->id]);

        // Seed one public library asset owned by Bob so alice's feed
        // has something to return.
        $this->makeExercise($bob, 'public');

        $response = $this->actingAs($alice)->getJson('/feed?per_page=20');
        $this->assertFeedFlatCursorEnvelope($response);
        $this->assertGreaterThanOrEqual(1, count($response->json('data')));

        // Each data row must be `{type, created_at, item: {...}}`.
        $response->assertJsonStructure([
            'data' => [
                '*' => ['type', 'created_at', 'item' => ['id']],
            ],
        ]);
        $row = $response->json('data.0');
        $this->assertContains(
            $row['type'],
            ['exercise', 'exercise_bundle', 'workout', 'program'],
            'feed item type must be one of the four canonical discriminators',
        );
    }

    public function test_active_program_show_envelope(): void
    {
        $alice = User::factory()->create();
        $program = $this->makeProgram($alice, 'public');
        $commit = $this->makeProgramCommit($program, $alice);
        \App\Models\ProgramDay::create([
            'uuid'              => (string) \Illuminate\Support\Str::uuid(),
            'program_commit_id' => $commit->id,
            'day_index'         => 0,
            'is_rest_day'       => false,
        ]);
        $active = UserActiveProgram::create([
            'user_id'           => $alice->id,
            'program_commit_id' => $commit->id,
            'start_date'        => '2026-04-01',
        ]);

        $response = $this->actingAs($alice)->getJson('/active-programs/' . $active->id);
        $this->assertShowEnvelope($response);
        $this->assertSame($active->id, $response->json('data.id'));
    }
}
