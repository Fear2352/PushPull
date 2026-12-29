<?php

namespace Tests\Feature\Slug;

use App\Models\RepoSlugHistory;
use App\Models\User;
use App\Services\Slug\SlugRedirectService;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\Request;
use Illuminate\Routing\Route;
use Symfony\Component\HttpFoundation\RedirectResponse;
use Tests\Concerns\CreatesAssets;
use Tests\TestCase;

/**
 * Integration tests for {@see SlugRedirectService}.
 *
 * The service is invoked from route `->missing()` closures in R2.
 * Until R2 lands those routes, we exercise the service directly with
 * synthesised Request objects that carry the route parameters the
 * real router would set. This is the same strategy as testing a
 * controller method in isolation with a pre-built Request.
 *
 * The service is deterministic and transactional — all state is in
 * the DB, so RefreshDatabase + the real Postgres test database is
 * the right harness.
 */
class SlugRedirectServiceTest extends TestCase
{
    use RefreshDatabase, CreatesAssets;

    private SlugRedirectService $service;
    private User $alice;

    protected function setUp(): void
    {
        parent::setUp();
        $this->seedLookups();
        $this->service = new SlugRedirectService();
        $this->alice = User::factory()->create(['username' => 'alice']);
    }

    // ── Helper: synthesise a Request with resolved route params ──────────

    /**
     * Extract the path (and optional query) portion of an absolute URL
     * so assertions stay host-independent. Laravel's `redirect()`
     * helper prepends `config('app.url')` to every target URL, which
     * is `https://api.push-pull.dev` in the test config — we only care
     * about the path/query for contract assertions.
     */
    private function pathAndQuery(string $url): string
    {
        $parts = parse_url($url);
        $path = $parts['path'] ?? '';
        $query = isset($parts['query']) ? '?' . $parts['query'] : '';
        return $path . $query;
    }

    private function requestWithRouteParams(
        string $method,
        string $path,
        array $routeParams,
    ): Request {
        $request = Request::create($path, $method);
        $route = new Route([$method], $path, []);
        // Bind the route to the request, then overwrite its parameters
        // with the resolved values the real router would have produced.
        $route->bind($request);
        foreach ($routeParams as $name => $value) {
            $route->setParameter($name, $value);
        }
        $request->setRouteResolver(fn () => $route);
        return $request;
    }

    // ── Happy path: rename redirect ──────────────────────────────────────

    public function test_redirects_to_current_slug_after_rename(): void
    {
        $exercise = $this->makeExercise($this->alice, name: 'Push Up');
        $exercise->update(['name' => 'Bench Press']);

        // Sanity check: history row was written.
        $this->assertSame(
            1,
            RepoSlugHistory::where('repo_id', $exercise->id)->count()
        );

        $request = $this->requestWithRouteParams(
            'GET',
            '/users/alice/exercises/push-up',
            ['user' => 'alice', 'exercise' => 'push-up'],
        );

        $response = $this->service->redirect($request, 'exercise');

        $this->assertInstanceOf(RedirectResponse::class, $response);
        $this->assertSame(301, $response->getStatusCode());
        $this->assertSame(
            '/users/alice/exercises/bench-press',
            $this->pathAndQuery($response->getTargetUrl())
        );
    }

    public function test_preserves_sub_route_in_redirect(): void
    {
        $exercise = $this->makeExercise($this->alice, name: 'Push Up');
        $exercise->update(['name' => 'Bench Press']);

        $request = $this->requestWithRouteParams(
            'GET',
            '/users/alice/exercises/push-up/muscles',
            ['user' => 'alice', 'exercise' => 'push-up'],
        );

        $response = $this->service->redirect($request, 'exercise');

        $this->assertSame(301, $response->getStatusCode());
        $this->assertSame(
            '/users/alice/exercises/bench-press/muscles',
            $this->pathAndQuery($response->getTargetUrl())
        );
    }

    public function test_preserves_query_string_in_redirect(): void
    {
        $exercise = $this->makeExercise($this->alice, name: 'Push Up');
        $exercise->update(['name' => 'Bench Press']);

        $request = $this->requestWithRouteParams(
            'GET',
            '/users/alice/exercises/push-up?commit_id=5',
            ['user' => 'alice', 'exercise' => 'push-up'],
        );

        $response = $this->service->redirect($request, 'exercise');

        $this->assertSame(301, $response->getStatusCode());
        $this->assertSame(
            '/users/alice/exercises/bench-press?commit_id=5',
            $this->pathAndQuery($response->getTargetUrl())
        );
    }

    public function test_redirects_through_rename_chain_to_latest_slug(): void
    {
        // Alice renames three times. The oldest URL still redirects
        // to the current slug (not the middle step).
        $exercise = $this->makeExercise($this->alice, name: 'Push Up');
        $exercise->update(['name' => 'Bench Press']);
        $exercise->update(['name' => 'Overhead Press']);

        $request = $this->requestWithRouteParams(
            'GET',
            '/users/alice/exercises/push-up',
            ['user' => 'alice', 'exercise' => 'push-up'],
        );

        $response = $this->service->redirect($request, 'exercise');

        $this->assertSame(
            '/users/alice/exercises/overhead-press',
            $this->pathAndQuery($response->getTargetUrl())
        );
    }

    // ── 404 paths ────────────────────────────────────────────────────────

    public function test_returns_404_for_unknown_user(): void
    {
        $request = $this->requestWithRouteParams(
            'GET',
            '/users/nobody/exercises/push-up',
            ['user' => 'nobody', 'exercise' => 'push-up'],
        );

        $this->expectException(\Symfony\Component\HttpKernel\Exception\NotFoundHttpException::class);
        $this->service->redirect($request, 'exercise');
    }

    public function test_returns_404_for_unknown_old_slug(): void
    {
        $this->makeExercise($this->alice, name: 'Push Up');
        // No rename ever happened, so there's no history row for
        // 'never-existed'.

        $request = $this->requestWithRouteParams(
            'GET',
            '/users/alice/exercises/never-existed',
            ['user' => 'alice', 'exercise' => 'never-existed'],
        );

        $this->expectException(\Symfony\Component\HttpKernel\Exception\NotFoundHttpException::class);
        $this->service->redirect($request, 'exercise');
    }

    public function test_returns_404_when_repo_has_been_soft_deleted(): void
    {
        $exercise = $this->makeExercise($this->alice, name: 'Push Up');
        $exercise->update(['name' => 'Bench Press']);
        $exercise->delete(); // soft delete

        $request = $this->requestWithRouteParams(
            'GET',
            '/users/alice/exercises/push-up',
            ['user' => 'alice', 'exercise' => 'push-up'],
        );

        $this->expectException(\Symfony\Component\HttpKernel\Exception\NotFoundHttpException::class);
        $this->service->redirect($request, 'exercise');
    }

    public function test_returns_404_for_unknown_repo_type(): void
    {
        $request = $this->requestWithRouteParams(
            'GET',
            '/users/alice/widgets/push-up',
            ['user' => 'alice', 'widget' => 'push-up'],
        );

        $this->expectException(\Symfony\Component\HttpKernel\Exception\NotFoundHttpException::class);
        $this->service->redirect($request, 'widget');
    }

    // ── Bundles, workouts, programs ──────────────────────────────────────

    public function test_redirect_works_for_bundle_with_exercise_bundles_url_segment(): void
    {
        $bundle = $this->makeBundle($this->alice, name: 'Push Day');
        $bundle->update(['name' => 'Chest Day']);

        $request = $this->requestWithRouteParams(
            'GET',
            '/users/alice/exercise-bundles/push-day',
            ['user' => 'alice', 'bundle' => 'push-day'],
        );

        $response = $this->service->redirect($request, 'bundle');

        $this->assertSame(301, $response->getStatusCode());
        $this->assertSame(
            '/users/alice/exercise-bundles/chest-day',
            $this->pathAndQuery($response->getTargetUrl())
        );
    }

    public function test_redirect_works_for_workout(): void
    {
        $workout = $this->makeWorkout($this->alice, name: 'Monday Push');
        $workout->update(['name' => 'Tuesday Pull']);

        $request = $this->requestWithRouteParams(
            'GET',
            '/users/alice/workouts/monday-push',
            ['user' => 'alice', 'workout' => 'monday-push'],
        );

        $response = $this->service->redirect($request, 'workout');

        $this->assertSame(
            '/users/alice/workouts/tuesday-pull',
            $this->pathAndQuery($response->getTargetUrl())
        );
    }

    public function test_redirect_works_for_program(): void
    {
        $program = $this->makeProgram($this->alice, name: 'PPL Six Day');
        $program->update(['name' => 'Upper Lower Four Day']);

        $request = $this->requestWithRouteParams(
            'GET',
            '/users/alice/programs/ppl-six-day',
            ['user' => 'alice', 'program' => 'ppl-six-day'],
        );

        $response = $this->service->redirect($request, 'program');

        $this->assertSame(
            '/users/alice/programs/upper-lower-four-day',
            $this->pathAndQuery($response->getTargetUrl())
        );
    }

    // ── Slug reuse (rename history ambiguity) ────────────────────────────

    public function test_redirects_to_latest_row_when_old_slug_was_reused(): void
    {
        // Alice creates "Push Up" (slug: push-up), renames it to
        // "Bench Press". Then she creates a new exercise "Push Up"
        // (again slug push-up because the first moved away), then
        // renames it to "Overhead Press". History now has two rows
        // for old_slug 'push-up'. The redirect must pick the newest.
        $first = $this->makeExercise($this->alice, name: 'Push Up');
        $first->update(['name' => 'Bench Press']);

        $second = $this->makeExercise($this->alice, name: 'Push Up');
        // Sleep to ensure `created_at` ordering is deterministic —
        // Postgres timestamp(0) precision can tie two very fast
        // inserts on the same second.
        sleep(1);
        $second->update(['name' => 'Overhead Press']);

        $request = $this->requestWithRouteParams(
            'GET',
            '/users/alice/exercises/push-up',
            ['user' => 'alice', 'exercise' => 'push-up'],
        );

        $response = $this->service->redirect($request, 'exercise');

        $this->assertSame(
            '/users/alice/exercises/overhead-press',
            $this->pathAndQuery($response->getTargetUrl())
        );
    }
}
