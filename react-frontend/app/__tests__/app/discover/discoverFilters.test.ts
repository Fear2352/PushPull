import { describe, it, expect } from "vitest";
import {
  DEFAULT_DISCOVER_URL_FILTERS,
  discoverUrlFiltersToApiParams,
  parseDiscoverUrl,
  parsedQueryToUrlFilters,
  serializeDiscoverUrl,
  urlFiltersToParsedQuery,
  type DiscoverUrlFilters,
} from "@/app/(app)/discover/discoverFilters";
import {
  DEFAULT_PARSED_QUERY,
  parseQuery,
} from "@/app/(app)/discover/searchSyntax";

const MUSCLES = ["chest", "biceps"];
const CATEGORIES = ["primary"];

describe("parseDiscoverUrl", () => {
  it("returns the canonical default for an empty querystring", () => {
    expect(parseDiscoverUrl(new URLSearchParams())).toEqual(
      DEFAULT_DISCOVER_URL_FILTERS
    );
  });

  it("parses every supported field", () => {
    const params = new URLSearchParams({
      types: "exercise,bundle",
      search: "push day",
      user: "alice",
      sort: "most_starred",
      is_forked: "true",
      is_starred: "false",
      created_after: "2026-01-01",
      created_before: "2026-04-09",
      exercise_muscles: "chest,biceps",
      exercise_categories: "primary",
    });
    const filters = parseDiscoverUrl(params);
    expect(filters).toMatchObject({
      types: ["exercise", "bundle"],
      search: "push day",
      user: "alice",
      sort: "most_starred",
      isForked: true,
      isStarred: false,
      createdAfter: "2026-01-01",
      createdBefore: "2026-04-09",
      exerciseMuscles: ["chest", "biceps"],
      exerciseCategories: ["primary"],
      cursor: null,
    });
  });

  it("drops unknown asset types silently", () => {
    const filters = parseDiscoverUrl(
      new URLSearchParams("types=exercise,foobar,workout")
    );
    expect(filters.types).toEqual(["exercise", "workout"]);
  });

  it("falls back to newest for unknown sort", () => {
    expect(
      parseDiscoverUrl(new URLSearchParams("sort=weird")).sort
    ).toBe("newest");
  });

  it("accepts sort=relevance from the URL", () => {
    expect(
      parseDiscoverUrl(new URLSearchParams("sort=relevance&search=bench")).sort
    ).toBe("relevance");
  });

  it("rejects malformed dates (Feb 31, slash separators)", () => {
    expect(
      parseDiscoverUrl(new URLSearchParams("created_after=2026-02-31"))
        .createdAfter
    ).toBeNull();
    expect(
      parseDiscoverUrl(new URLSearchParams("created_before=2026/04/09"))
        .createdBefore
    ).toBeNull();
  });

  it("parses is_forked / is_starred booleans in multiple forms", () => {
    expect(
      parseDiscoverUrl(new URLSearchParams("is_forked=1")).isForked
    ).toBe(true);
    expect(
      parseDiscoverUrl(new URLSearchParams("is_forked=0")).isForked
    ).toBe(false);
    expect(
      parseDiscoverUrl(new URLSearchParams("is_starred=true")).isStarred
    ).toBe(true);
  });

  it("picks up a cursor when present (non-canonical URL)", () => {
    expect(
      parseDiscoverUrl(new URLSearchParams("cursor=abc")).cursor
    ).toBe("abc");
  });

  it("dedupes repeated values in csv fields", () => {
    expect(
      parseDiscoverUrl(
        new URLSearchParams("types=exercise,exercise,bundle")
      ).types
    ).toEqual(["exercise", "bundle"]);
  });
});

describe("serializeDiscoverUrl", () => {
  it("emits an empty querystring for the canonical default", () => {
    expect(serializeDiscoverUrl(DEFAULT_DISCOVER_URL_FILTERS).toString()).toBe(
      ""
    );
  });

  it("strips defaults but keeps non-default values", () => {
    const out = serializeDiscoverUrl({
      ...DEFAULT_DISCOVER_URL_FILTERS,
      types: ["exercise"],
      search: "bench",
      sort: "most_forked",
    });
    expect(out.get("types")).toBe("exercise");
    expect(out.get("search")).toBe("bench");
    expect(out.get("sort")).toBe("most_forked");
    expect(out.get("user")).toBeNull();
  });

  it("never writes the cursor to the URL", () => {
    const out = serializeDiscoverUrl({
      ...DEFAULT_DISCOVER_URL_FILTERS,
      cursor: "opaque-cursor-value",
    });
    expect(out.toString()).toBe("");
  });

  it("emits is_forked / is_starred as true|false strings", () => {
    const out = serializeDiscoverUrl({
      ...DEFAULT_DISCOVER_URL_FILTERS,
      isForked: true,
      isStarred: false,
    });
    expect(out.get("is_forked")).toBe("true");
    expect(out.get("is_starred")).toBe("false");
  });

  it("emits muscle + category csvs", () => {
    const out = serializeDiscoverUrl({
      ...DEFAULT_DISCOVER_URL_FILTERS,
      exerciseMuscles: ["chest", "biceps"],
      exerciseCategories: ["primary"],
    });
    expect(out.get("exercise_muscles")).toBe("chest,biceps");
    expect(out.get("exercise_categories")).toBe("primary");
  });
});

describe("parseDiscoverUrl ∘ serializeDiscoverUrl round-trip", () => {
  function roundTrip(filters: DiscoverUrlFilters) {
    const params = serializeDiscoverUrl(filters);
    const reparsed = parseDiscoverUrl(params);
    // Cursor is never serialised, so it always reads back as null.
    expect(reparsed).toEqual({ ...filters, cursor: null });
  }

  it("round-trips a trivial filter state", () => {
    roundTrip(DEFAULT_DISCOVER_URL_FILTERS);
  });

  it("round-trips a fully-populated filter state", () => {
    roundTrip({
      types: ["exercise", "workout"],
      search: "push day",
      user: "alice",
      sort: "most_starred",
      isForked: true,
      isStarred: false,
      createdAfter: "2026-01-01",
      createdBefore: "2026-04-09",
      exerciseMuscles: ["chest", "biceps"],
      exerciseCategories: ["primary"],
      cursor: null,
    });
  });
});

describe("bridge: parsedQueryToUrlFilters / urlFiltersToParsedQuery", () => {
  it("converts a parsed query into url filters", () => {
    const parsed = parseQuery(
      "pull ups type:exercise muscle:chest sort:most_starred",
      MUSCLES,
      CATEGORIES
    );
    const filters = parsedQueryToUrlFilters(parsed);
    expect(filters).toEqual({
      ...DEFAULT_DISCOVER_URL_FILTERS,
      search: "pull ups",
      types: ["exercise"],
      exerciseMuscles: ["chest"],
      sort: "most_starred",
    });
  });

  it("converts url filters back into a parsed query", () => {
    const parsed = urlFiltersToParsedQuery({
      ...DEFAULT_DISCOVER_URL_FILTERS,
      search: "pull ups",
      types: ["exercise"],
      exerciseMuscles: ["chest"],
      sort: "most_starred",
    });
    expect(parsed).toEqual({
      ...DEFAULT_PARSED_QUERY,
      text: "pull ups",
      types: ["exercise"],
      exerciseMuscles: ["chest"],
      sort: "most_starred",
    });
  });

  it("parsedQueryToUrlFilters drops warnings + never sets the cursor", () => {
    const parsed = parseQuery("sort:weird", MUSCLES, CATEGORIES);
    expect(parsed.warnings.length).toBeGreaterThan(0);
    const filters = parsedQueryToUrlFilters(parsed);
    expect(filters.cursor).toBeNull();
    // No warnings on the url-filters side — it's just state.
    expect((filters as unknown as { warnings?: unknown }).warnings).toBeUndefined();
  });
});

describe("discoverUrlFiltersToApiParams", () => {
  it("returns an empty object for the canonical default", () => {
    expect(discoverUrlFiltersToApiParams(DEFAULT_DISCOVER_URL_FILTERS)).toEqual(
      {}
    );
  });

  it("includes every non-default field", () => {
    const params = discoverUrlFiltersToApiParams({
      types: ["exercise", "workout"],
      search: "push",
      user: "alice",
      sort: "most_starred",
      isForked: true,
      isStarred: false,
      createdAfter: "2026-01-01",
      createdBefore: "2026-04-09",
      exerciseMuscles: ["chest"],
      exerciseCategories: ["primary"],
      cursor: "opaque-cursor",
    });
    expect(params).toEqual({
      types: "exercise,workout",
      search: "push",
      user: "alice",
      sort: "most_starred",
      is_forked: true,
      is_starred: false,
      created_after: "2026-01-01",
      created_before: "2026-04-09",
      exercise_muscles: "chest",
      exercise_categories: "primary",
      cursor: "opaque-cursor",
    });
  });

  it("omits sort when it equals newest", () => {
    expect(
      discoverUrlFiltersToApiParams({
        ...DEFAULT_DISCOVER_URL_FILTERS,
        search: "push",
      })
    ).toEqual({ search: "push" });
  });
});
