/**
 * Centralised URL construction helpers for repo detail pages.
 *
 * Every `<Link>` to a repo in the PushPull frontend must be built via one
 * of these helpers rather than hand-rolling a template literal. This keeps
 * the URL scheme consistent across every call site and prevents drift if
 * the URL shape ever changes again.
 *
 * The helpers build the **frontend address-bar URL** that a user sees in
 * their browser — not the backend API URL. The two differ in one place:
 * the bundle segment is `bundles` in the frontend address bar but
 * `exercise-bundles` in the backend API. The API module layer
 * (`lib/api/bundles.ts`) owns the backend-side segment; the address-bar
 * segment lives here.
 *
 * Every username and slug passed in is percent-encoded via
 * `encodeURIComponent` so callers can pass the raw values straight from an
 * API response without worrying about special characters. Slugs generated
 * by the backend `Slugger` service are always URL-safe lowercase
 * alphanumeric with interior dashes, but callers may also pass unverified
 * username input (e.g. from a form submission) and we want the helper to
 * be safe by default.
 *
 * See `documentation/frontend/repo_slug_rework.md` §Link-construction
 * helper for the motivation and the wider rework context.
 */

/**
 * Frontend-facing repo kinds. These double as the URL segment name in the
 * address bar (e.g. `bundles` not `exercise-bundles`). Keep this union in
 * sync with the directory tree under `app/(app)/users/[username]/`.
 */
export type RepoKind = "exercises" | "bundles" | "workouts" | "programs";

/**
 * Repo kinds that have versioned commits. Exercises are flat (no commit
 * history), so they can never have a `/commits/new` sub-route.
 */
export type VersionedRepoKind = "bundles" | "workouts" | "programs";

/**
 * Returns the canonical address-bar URL for a repo detail page.
 *
 * ```ts
 * repoUrl("bundles", "alice", "push-pull-split")
 * // → "/users/alice/bundles/push-pull-split"
 * ```
 */
export function repoUrl(
  kind: RepoKind,
  username: string,
  slug: string
): string {
  return `/users/${encodeURIComponent(username)}/${kind}/${encodeURIComponent(slug)}`;
}

/**
 * Returns the edit sub-route for a repo.
 *
 * ```ts
 * repoEditUrl("workouts", "alice", "monday-push")
 * // → "/users/alice/workouts/monday-push/edit"
 * ```
 */
export function repoEditUrl(
  kind: RepoKind,
  username: string,
  slug: string
): string {
  return `${repoUrl(kind, username, slug)}/edit`;
}

/**
 * Returns the new-commit sub-route for a versioned repo (bundle / workout
 * / program). Exercises have no commit history and are excluded at the
 * type level.
 *
 * ```ts
 * repoNewCommitUrl("programs", "alice", "ppl-6-day")
 * // → "/users/alice/programs/ppl-6-day/commits/new"
 * ```
 */
export function repoNewCommitUrl(
  kind: VersionedRepoKind,
  username: string,
  slug: string
): string {
  return `${repoUrl(kind, username, slug)}/commits/new`;
}

/**
 * The canonical URL for the stats detail page of a specific exercise,
 * addressed by its owning user's username and the exercise's slug.
 * Mirrors the repo URL pattern — the same exercise slug that addresses
 * the repo detail page addresses the stats page.
 */
export function statsDetailUrl(username: string, slug: string): string {
  return `/stats/users/${encodeURIComponent(username)}/exercises/${encodeURIComponent(slug)}`;
}
