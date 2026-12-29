<?php

namespace App\Services\Slug;

use App\Models\Exercise;
use App\Models\ExerciseBundle;
use App\Models\Program;
use App\Models\RepoSlugHistory;
use App\Models\User;
use App\Models\Workout;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Http\Request;
use Symfony\Component\HttpFoundation\Response;

/**
 * Resolves stale repo URLs against the `repo_slug_history` table and
 * returns a 301 redirect to the current slug.
 *
 * Invoked from each repo-scoped route's `->missing()` closure (R2).
 * When Laravel's normal route-model binding cannot find a repo by the
 * URL's slug, Laravel calls the `->missing()` handler with the request;
 * we look the slug up in the history table, resolve the repo's current
 * slug, and redirect — preserving the sub-path and query string so
 * nested URLs (`/edit`, `/commits/new`, etc.) and deep-links continue
 * to work after a rename.
 *
 * Route params are read from the request via `$request->route(...)`.
 * The repoType parameter tells the service which table to query and
 * which route param holds the slug (e.g. `exercise` → `{exercise:slug}`
 * → `$request->route('exercise')`).
 *
 * On any unresolvable state (unknown username, unknown slug in history,
 * force-deleted repo), the service aborts with 404 — the default
 * binding-missing behaviour.
 */
final class SlugRedirectService
{
    /**
     * Mapping from polymorphic repo type discriminator to the URL
     * segment used in the nested route. Used to rewrite the request
     * path into the target redirect path while preserving everything
     * before and after the `/users/{u}/{segment}/{slug}` portion.
     *
     * IMPORTANT: this map must stay in sync with R2's actual route
     * definitions in `routes/api.php`. If R2 renames any of these
     * segments (e.g. `exercise-bundles` → `bundles`), update here too.
     */
    private const URL_SEGMENT = [
        'exercise' => 'exercises',
        'bundle' => 'exercise-bundles',
        'workout' => 'workouts',
        'program' => 'programs',
    ];

    public function redirect(Request $request, string $repoType): Response
    {
        if (!isset(self::URL_SEGMENT[$repoType])) {
            abort(404);
        }

        $username = $request->route('user');
        // If Laravel resolved the user via {user:username} binding, the
        // route param is the User model; otherwise it's the raw string.
        if ($username instanceof User) {
            $user = $username;
            $username = $user->username;
        } elseif (is_string($username) && $username !== '') {
            $user = User::where('username', $username)->first();
        } else {
            abort(404);
        }

        if (!$user) {
            abort(404);
        }

        // The slug param name matches the repo type discriminator
        // (e.g. {exercise:slug} → $request->route('exercise')).
        $oldSlugParam = $request->route($repoType);
        if (!is_string($oldSlugParam) || $oldSlugParam === '') {
            abort(404);
        }

        $history = RepoSlugHistory::query()
            ->where('repo_type', $repoType)
            ->where('created_by', $user->id)
            ->where('old_slug', $oldSlugParam)
            ->latest('created_at')
            ->first();

        if (!$history) {
            abort(404);
        }

        $model = $this->resolveModel($repoType, (int) $history->repo_id);
        if (!$model) {
            abort(404);
        }

        $newPath = $this->rewritePath(
            $request->path(),
            $username,
            self::URL_SEGMENT[$repoType],
            $oldSlugParam,
            (string) $model->slug,
        );

        $query = $request->getQueryString();

        return redirect($newPath . ($query !== null && $query !== '' ? '?' . $query : ''), 301);
    }

    /**
     * Rewrite the `/users/{u}/{segment}/{oldSlug}` portion of the
     * request path with `/users/{u}/{segment}/{newSlug}`, preserving
     * everything before (there shouldn't be anything before in the
     * API, but the path is always prefixed with `/`) and everything
     * after (`/edit`, `/commits/new`, `/muscles`, etc.).
     *
     * Only the first occurrence is rewritten — defence in depth in
     * case the URL happens to contain the old slug as a sub-segment
     * later in the path.
     */
    private function rewritePath(
        string $requestPath,
        string $username,
        string $segment,
        string $oldSlug,
        string $newSlug,
    ): string {
        $path = '/' . ltrim($requestPath, '/');
        $needle = "/users/{$username}/{$segment}/{$oldSlug}";
        $replacement = "/users/{$username}/{$segment}/{$newSlug}";
        $pos = strpos($path, $needle);
        if ($pos === false) {
            // Shouldn't happen if the route binding was parsed
            // correctly, but be defensive — fall back to 404 rather
            // than silently redirect somewhere unexpected.
            abort(404);
        }
        return substr_replace($path, $replacement, $pos, strlen($needle));
    }

    private function resolveModel(string $repoType, int $id): ?Model
    {
        $model = match ($repoType) {
            'exercise' => Exercise::find($id),
            'bundle'   => ExerciseBundle::find($id),
            'workout'  => Workout::find($id),
            'program'  => Program::find($id),
        };

        // Soft-deleted rows are invisible to `find()` because of the
        // SoftDeletes global scope, so a null return here covers both
        // "hard-deleted" and "soft-deleted". That's the right behaviour
        // — a soft-deleted repo is semantically gone from the user's
        // library and should not redirect.
        return $model;
    }
}
