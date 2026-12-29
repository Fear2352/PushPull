/**
 * Frontend slug validation helper + reserved keyword list.
 *
 * The backend `App\Services\Slug\Slugger` service is the source of truth
 * for slug format and the reserved-keyword list. This module mirrors both
 * so the frontend can:
 *
 *  - pre-validate URL segments before handing them to a client component
 *    (server wrappers under `app/(app)/users/[username]/{type}/[slug]/`
 *    reject invalid values with `notFound()` before any React mounts),
 *  - assert in tests that the frontend list has not drifted from the
 *    backend list (the drift-assertion test reads both sources).
 *
 * **Source of truth**: `laravel-backend/app/app/Services/Slug/Slugger.php`.
 * If the backend ever adds or removes a reserved keyword, update
 * `RESERVED_SLUGS` here and the drift test will flag any mismatch.
 */

/**
 * Maximum length of a slug. Mirrors `Slugger::MAX_LENGTH` on the backend,
 * which matches the `slug` column width.
 */
export const SLUG_MAX_LENGTH = 80;

/**
 * Slugs that would collide with nested route keywords under
 * `/users/{username}/{type}/{slug}`. Mirrors `Slugger::RESERVED_SLUGS`.
 *
 * Marked `as const` so TypeScript narrows it to a readonly tuple of string
 * literals and the drift-assertion test can compare element-for-element
 * against the backend list.
 */
export const RESERVED_SLUGS = [
  "new",
  "edit",
  "delete",
  "commits",
  "merge",
  "squash",
  "fork",
  "star",
  "export",
  "muscles",
] as const;

/**
 * Regex matching the backend slug format. Mirrors the regex in
 * `Slugger::isValid()`:
 *
 *   /^[a-z0-9]([a-z0-9]|-(?=[a-z0-9]))*$/
 *
 *  - lowercase alphanumeric start
 *  - interior characters are either alphanumeric or a single dash followed
 *    by an alphanumeric (prevents consecutive dashes and trailing dashes)
 *  - single-character slugs ("a") are allowed via the empty zero-or-more
 *    group
 */
const SLUG_FORMAT_REGEX = /^[a-z0-9]([a-z0-9]|-(?=[a-z0-9]))*$/;

/**
 * Returns true if the value is a well-formed slug that the backend would
 * accept. The format check is the same as `Slugger::isValid` on the
 * backend.
 *
 * Note: this does NOT check the reserved-keyword list — a slug can be
 * well-formed and also reserved. Use `isReservedSlug` for that.
 */
export function isValidSlug(value: string): boolean {
  if (value.length === 0 || value.length > SLUG_MAX_LENGTH) return false;
  return SLUG_FORMAT_REGEX.test(value);
}

/**
 * Returns true if the slug collides with a nested route keyword. The
 * backend rejects reserved slugs at validation time, but the frontend also
 * surfaces this check in forms (inline error on the name input) and in
 * server wrappers (reject before mounting).
 */
export function isReservedSlug(value: string): boolean {
  return (RESERVED_SLUGS as readonly string[]).includes(value);
}

/**
 * Returns true if the value is safe to use as a URL segment — well-formed
 * and not reserved. This is the "can this appear in a repo URL?" check.
 */
export function isRoutableSlug(value: string): boolean {
  return isValidSlug(value) && !isReservedSlug(value);
}

/**
 * Returns true if the value is safe to use as a `{username}` URL segment.
 *
 * Usernames are validated by the backend at registration time; this is a
 * defensive check for server wrappers that unpack Next.js dynamic route
 * params. The rule is deliberately loose (any non-empty value without
 * path separators or control characters) because usernames can legally
 * contain characters that slugs cannot — the full character policy lives
 * in the backend user validation, not here.
 */
export function isValidUsernameSegment(value: string): boolean {
  if (value.length === 0 || value.length > 255) return false;
  return !/[\\/\u0000-\u001f]/.test(value);
}
