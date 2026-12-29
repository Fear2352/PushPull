import { describe, it, expect } from "vitest";

/**
 * Phase 23.13: URL filter state integration tests.
 *
 * Verifies that all filtered pages (library, discover, starred) preserve
 * filters in URL params such that:
 *   1. Filters serialize → URL → parse round-trips correctly
 *   2. Default filters produce an empty querystring (clean URLs)
 *   3. Unknown/invalid values are silently dropped (graceful degradation)
 *   4. Cursor is NEVER written to the URL (discover infinite scroll rule)
 *
 * Individual component tests already verify the UI-level flow (chip click →
 * router.replace → searchParams → API call). This integration test focuses
 * on the serialization/parsing contract that underpins shareability and
 * back-button behavior.
 */

// ── Discover filters ─────────────────────────────────────────────────────

import {
  DEFAULT_DISCOVER_URL_FILTERS,
  parseDiscoverUrl,
  serializeDiscoverUrl,
  type DiscoverUrlFilters,
} from "@/app/(app)/discover/discoverFilters";

describe("discover URL filter state — shareability invariants", () => {
  it("default filters produce an empty querystring", () => {
    const qs = serializeDiscoverUrl(DEFAULT_DISCOVER_URL_FILTERS);
    expect(qs.toString()).toBe("");
  });

  it("round-trips every supported filter field", () => {
    const filters: DiscoverUrlFilters = {
      types: ["exercise", "workout"],
      search: "push pull type:exercise",
      user: "alice",
      sort: "most_starred",
      isForked: true,
      isStarred: false,
      createdAfter: "2026-01-01",
      createdBefore: "2026-04-09",
      exerciseMuscles: ["chest", "biceps"],
      exerciseCategories: ["primary"],
      cursor: null,
    };
    const serialized = serializeDiscoverUrl(filters);
    const reparsed = parseDiscoverUrl(serialized);
    expect(reparsed).toEqual(filters);
  });

  it("cursor is NEVER written to the URL", () => {
    const filters = {
      ...DEFAULT_DISCOVER_URL_FILTERS,
      cursor: "eyJ0eXBlIjoiZXhlcmNpc2UiLCJpZCI6NDJ9",
    };
    const serialized = serializeDiscoverUrl(filters);
    expect(serialized.has("cursor")).toBe(false);
    // Parsing back gives cursor: null.
    const reparsed = parseDiscoverUrl(serialized);
    expect(reparsed.cursor).toBeNull();
  });

  it("unknown type values are silently dropped", () => {
    const params = new URLSearchParams("types=exercise,foobar,bundle");
    expect(parseDiscoverUrl(params).types).toEqual(["exercise", "bundle"]);
  });

  it("unknown sort falls back to 'newest'", () => {
    const params = new URLSearchParams("sort=bogus");
    expect(parseDiscoverUrl(params).sort).toBe("newest");
  });

  it("malformed dates are dropped", () => {
    const params = new URLSearchParams(
      "created_after=not-a-date&created_before=2026/04/09"
    );
    const filters = parseDiscoverUrl(params);
    expect(filters.createdAfter).toBeNull();
    expect(filters.createdBefore).toBeNull();
  });
});

// ── Library hub filters ──────────────────────────────────────────────────
//
// Library URL parsing + serialisation moved to
// `app/(app)/library/libraryFilters.ts` in the 2026-04-24 Library +
// Filter Rework (Phase C). The comprehensive parse/serialise coverage
// lives in `__tests__/app/library/libraryFilters.test.ts`. The stale
// parseTypes/isVisibility/isSortKey helpers from the legacy
// `LibraryHubClient` merge-in-client implementation are gone.

// ── Search syntax round-trip ─────────────────────────────────────────────

import {
  parseQuery,
  serializeQuery,
  DEFAULT_PARSED_QUERY,
} from "@/app/(app)/discover/searchSyntax";

const MUSCLES = ["chest", "biceps", "triceps"];
const CATEGORIES = ["primary", "secondary"];

describe("search syntax → URL round-trip", () => {
  it("parseQuery(serializeQuery(parsed)) ≡ parsed for a complex query", () => {
    const input = "push day type:exercise,workout muscle:chest sort:most_starred";
    const parsed = parseQuery(input, MUSCLES, CATEGORIES);
    const serialized = serializeQuery(parsed);
    const reparsed = parseQuery(serialized, MUSCLES, CATEGORIES);
    // Strip warnings for comparison — they may differ due to inapplicable-filter
    // passes depending on types present.
    expect({ ...reparsed, warnings: [] }).toEqual({ ...parsed, warnings: [] });
  });

  it("empty input produces the default parsed query", () => {
    const parsed = parseQuery("", MUSCLES, CATEGORIES);
    expect(parsed).toEqual({ ...DEFAULT_PARSED_QUERY, warnings: [] });
  });

  it("unknown tokens produce warnings but are otherwise dropped", () => {
    const parsed = parseQuery("foo:bar baz:qux", MUSCLES, CATEGORIES);
    expect(parsed.warnings.length).toBe(2);
    expect(parsed.text).toBe("");
  });
});
