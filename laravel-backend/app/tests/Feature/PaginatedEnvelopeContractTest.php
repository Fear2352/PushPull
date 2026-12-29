<?php

namespace Tests\Feature;

use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use PHPUnit\Framework\Attributes\DataProvider;
use Tests\Concerns\CreatesAssets;
use Tests\TestCase;

/**
 * Cross-endpoint regression: every paginated list must serialise the
 * Laravel API Resource Collection envelope
 * (`{data, links:{first,last,prev,next}, meta:{current_page, from, last_page,
 *   path, per_page, to, total}}`).
 *
 * Motivation: 2026-04-17 the frontend shipped a `PaginatedResponseSchema`
 * expecting the flat paginator shape (`{data, current_page, per_page,
 * total, last_page}`). Every real response failed `ApiShapeError` at
 * runtime, every list page reported "no data" even when the backend
 * returned 50 rows, and the vitest mocks had been written to match the
 * broken schema so the drift went unnoticed until manual QA. This test
 * pins the wire contract on the backend side so the mismatch fails CI
 * on the next accidental refactor (e.g. "simplify" a `Resource::collection`
 * call back to `->paginate()` without remembering the envelope).
 *
 * The frontend pair lives at
 * `react-frontend/app/__tests__/lib/types/sharedSchema.test.ts`.
 *
 * Phase A Phase 7 (2026-04-18) kept this file as a narrow regression pin
 * for the original four endpoints and added a broader cross-endpoint
 * companion at `ApiEnvelopeContractTest.php`. See that file for the
 * generalised coverage.
 */
class PaginatedEnvelopeContractTest extends TestCase
{
    use RefreshDatabase, CreatesAssets;

    protected function setUp(): void
    {
        parent::setUp();
        $this->seedLookups();
    }

    /**
     * The unified `/library` endpoint + a factory closure that
     * guarantees at least one row exists for the authed user.
     *
     * Pre-2026-04-24 this was a 4-endpoint parametric (`/exercises`,
     * `/exercise-bundles`, `/workouts`, `/programs`). The 4 stale
     * per-type routes were retired by the library + filter rework
     * (Phase A) in favour of a single merged-in-PHP `/library`
     * endpoint that still emits the canonical `{data, links, meta}`
     * paginator envelope — so this pin collapses to a single
     * endpoint while keeping identical assertions.
     */
    public static function listEndpointProvider(): array
    {
        return [
            'library' => [
                '/library',
                fn (self $t, User $u) => $t->makeExercise($u, 'public'),
            ],
        ];
    }

    #[DataProvider('listEndpointProvider')]
    public function test_populated_list_exposes_data_links_meta_envelope(string $url, \Closure $make): void
    {
        $alice = User::factory()->create();
        $make($this, $alice);

        $response = $this->actingAs($alice)->getJson($url);
        $response->assertOk();

        $response->assertJsonStructure([
            'data',
            'links' => ['first', 'last', 'prev', 'next'],
            'meta' => ['current_page', 'from', 'last_page', 'path', 'per_page', 'to', 'total'],
        ]);

        // Guard against silent regression to the flat paginator shape.
        // If `current_page` ever reappears at the root, the frontend
        // schema transform (which maps `meta.current_page` → root) will
        // still work, but the *shape pin* should fail so we catch the
        // drift on the backend side.
        $this->assertArrayNotHasKey('current_page', $response->json());
        $this->assertArrayNotHasKey('last_page', $response->json());
        $this->assertArrayNotHasKey('per_page', $response->json());
        $this->assertArrayNotHasKey('total', $response->json());

        $this->assertIsInt($response->json('meta.current_page'));
        $this->assertIsInt($response->json('meta.last_page'));
        $this->assertIsInt($response->json('meta.per_page'));
        $this->assertIsInt($response->json('meta.total'));
        $this->assertGreaterThanOrEqual(1, $response->json('meta.total'));
    }

    #[DataProvider('listEndpointProvider')]
    public function test_empty_list_still_exposes_data_links_meta_envelope(string $url): void
    {
        // Fresh user with zero rows — the envelope must still appear,
        // because the frontend uses the paginator metadata to decide
        // "no results" vs. "error loading results". Empty-payload
        // validation drift was the exact failure mode that took down
        // `/active-programs` on 2026-04-17.
        $alice = User::factory()->create();

        $response = $this->actingAs($alice)->getJson($url);
        $response->assertOk();
        $response->assertJsonStructure([
            'data',
            'links' => ['first', 'last', 'prev', 'next'],
            'meta' => ['current_page', 'last_page', 'per_page', 'total'],
        ]);
        $this->assertSame([], $response->json('data'));
        $this->assertSame(0, $response->json('meta.total'));
    }

    public function test_active_programs_index_exposes_data_links_meta_envelope(): void
    {
        // `/active-programs` uses its own controller (`ActiveProgramController`)
        // with the same envelope. Tested separately because the setup
        // needs a UserActiveProgram row, not a library asset.
        $alice = User::factory()->create();

        $response = $this->actingAs($alice)->getJson('/active-programs');
        $response->assertOk();
        $response->assertJsonStructure([
            'data',
            'links' => ['first', 'last', 'prev', 'next'],
            'meta' => ['current_page', 'from', 'last_page', 'path', 'per_page', 'to', 'total'],
        ]);
        $this->assertSame(0, $response->json('meta.total'));
    }
}
