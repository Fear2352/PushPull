<?php

namespace App\Services\Slug;

use Illuminate\Support\Str;

/**
 * Pure slug normalisation + validation service.
 *
 * Responsibility is intentionally narrow: turn a free-text name into a
 * URL-safe slug, and answer yes/no questions about a slug's format and
 * reserved status. There is NO `uniqueSlug` / collision-resolution method
 * here by design — every caller that needs uniqueness must resolve it
 * explicitly at the FormRequest layer (hard-reject) or, for the one-shot
 * backfill migration, inline in that migration. Keeping this service
 * collision-free means there is exactly one place in application code
 * that silently suffixes a slug (the backfill), which is easier to audit
 * than a general-purpose helper.
 */
final class Slugger
{
    /**
     * Maximum length of a generated slug. Chosen to match the 80-char
     * `slug` column width. The partial unique index is on (created_by,
     * slug), so the overall key width is (int, 80) which comfortably
     * fits a B-tree page.
     */
    public const MAX_LENGTH = 80;

    /**
     * Slugs that would collide with nested route keywords under
     * `/users/{username}/{type}/{slug}`. Rejected at validation time so
     * the user understands the constraint and picks a different name.
     */
    public const RESERVED_SLUGS = [
        'new',
        'edit',
        'delete',
        'commits',
        'merge',
        'squash',
        'fork',
        'star',
        'export',
        'muscles',
    ];

    /**
     * Normalise a free-text name to a URL-safe slug.
     *
     * Uses Laravel's Str::slug under the hood, which handles unicode
     * transliteration (when php-intl is available), strips punctuation,
     * collapses whitespace to dashes, and lowercases the result.
     *
     * Returns an empty string if the input contains no characters that
     * can be represented in a URL (e.g. a name of all emojis). Callers
     * MUST check for empty string and reject at the validation layer.
     */
    public function slug(string $name): string
    {
        $slug = Str::slug($name, '-');
        return substr($slug, 0, self::MAX_LENGTH);
    }

    /**
     * Returns true if the slug matches a reserved keyword that would
     * conflict with a nested route. Used by FormRequest validation and
     * by the HasSlug trait's safety-net assertion.
     */
    public function isReserved(string $slug): bool
    {
        return in_array($slug, self::RESERVED_SLUGS, true);
    }

    /**
     * Returns true if the slug has the expected format:
     * - non-empty
     * - at most MAX_LENGTH characters
     * - lowercase alphanumeric with optional interior dashes
     * - no leading / trailing / consecutive dashes
     *
     * Used as a safety-net check in the HasSlug trait. FormRequest
     * validation should reject bad input before it reaches the model,
     * but if a seeder or console command bypasses validation the trait
     * uses this method to fail cleanly instead of writing garbage.
     */
    public function isValid(string $slug): bool
    {
        if ($slug === '' || strlen($slug) > self::MAX_LENGTH) {
            return false;
        }
        // Single-char slug ("a") is valid — the outer group with `?`
        // matches the empty case. Multi-char slugs require the last
        // char to be alphanumeric (no trailing dash). Consecutive
        // dashes are excluded by Str::slug's internal collapse step,
        // but this regex also rejects `a--b` explicitly for belt-and-
        // braces.
        return preg_match('/^[a-z0-9]([a-z0-9]|-(?=[a-z0-9]))*$/', $slug) === 1;
    }
}
