import { describe, expect, it } from "vitest";

import {
  DEFAULT_PER_PAGE,
  activeFilterCount,
  hasAnyFilter,
  libraryStateToApiParams,
  parseLibraryUrl,
  serializeLibraryUrl,
  type LibraryUrlState,
} from "@/app/(app)/library/libraryFilters";

function defaults(
  overrides: Partial<LibraryUrlState> = {},
): LibraryUrlState {
  return {
    search: "",
    types: [],
    visibility: null,
    scope: "library",
    sort: "recently_updated",
    isForked: null,
    createdAfter: null,
    createdBefore: null,
    exerciseMuscles: [],
    exerciseCategories: [],
    page: 1,
    perPage: null,
    ...overrides,
  };
}

describe("parseLibraryUrl", () => {
  it("returns defaults for an empty URL", () => {
    const state = parseLibraryUrl(new URLSearchParams());
    expect(state).toEqual(defaults());
  });

  it("parses every recognised filter", () => {
    const p = new URLSearchParams({
      search: "bench",
      types: "exercise,workout",
      visibility: "public",
      is_library: "hidden",
      sort: "most_starred",
      is_forked: "true",
      created_after: "2026-01-01",
      created_before: "2026-12-31",
      exercise_muscles: "Chest,Back",
      exercise_categories: "Push",
      page: "3",
      per_page: "50",
    });
    const state = parseLibraryUrl(p);
    expect(state).toEqual(
      defaults({
        search: "bench",
        types: ["exercise", "workout"],
        visibility: "public",
        scope: "hidden",
        sort: "most_starred",
        isForked: true,
        createdAfter: "2026-01-01",
        createdBefore: "2026-12-31",
        exerciseMuscles: ["chest", "back"],
        exerciseCategories: ["push"],
        page: 3,
        perPage: 50,
      }),
    );
  });

  it("drops unknown type values and keeps valid ones", () => {
    const state = parseLibraryUrl(
      new URLSearchParams({ types: "exercise,garbage,workout" }),
    );
    expect(state.types).toEqual(["exercise", "workout"]);
  });

  it("coerces `is_forked` 1/0 to boolean true/false", () => {
    expect(
      parseLibraryUrl(new URLSearchParams({ is_forked: "1" })).isForked,
    ).toBe(true);
    expect(
      parseLibraryUrl(new URLSearchParams({ is_forked: "0" })).isForked,
    ).toBe(false);
    expect(
      parseLibraryUrl(new URLSearchParams({ is_forked: "nope" })).isForked,
    ).toBeNull();
  });

  it("rejects malformed dates", () => {
    const state = parseLibraryUrl(
      new URLSearchParams({
        created_after: "2026/04/24",
        created_before: "not-a-date",
      }),
    );
    expect(state.createdAfter).toBeNull();
    expect(state.createdBefore).toBeNull();
  });

  it("clamps per_page to the [1, 100] range and ignores zero/negative", () => {
    expect(
      parseLibraryUrl(new URLSearchParams({ per_page: "500" })).perPage,
    ).toBe(100);
    expect(
      parseLibraryUrl(new URLSearchParams({ per_page: "0" })).perPage,
    ).toBeNull();
    expect(
      parseLibraryUrl(new URLSearchParams({ per_page: "-5" })).perPage,
    ).toBeNull();
  });

  it("falls back to page=1 for malformed page", () => {
    expect(parseLibraryUrl(new URLSearchParams({ page: "0" })).page).toBe(1);
    expect(
      parseLibraryUrl(new URLSearchParams({ page: "abc" })).page,
    ).toBe(1);
  });
});

describe("serializeLibraryUrl — canonical URLs omit defaults", () => {
  it("returns an empty URLSearchParams for the default state", () => {
    expect(serializeLibraryUrl(defaults()).toString()).toBe("");
  });

  it("includes only non-default fields", () => {
    const state = defaults({
      types: ["workout"],
      sort: "most_starred",
      page: 2,
    });
    const qs = serializeLibraryUrl(state).toString();
    expect(qs).toContain("types=workout");
    expect(qs).toContain("sort=most_starred");
    expect(qs).toContain("page=2");
    expect(qs).not.toContain("is_library");
    expect(qs).not.toContain("search");
  });

  it("round-trips a fully-populated state", () => {
    const state = defaults({
      search: "bench",
      types: ["exercise", "workout"],
      visibility: "public",
      scope: "all",
      sort: "alphabetical",
      isForked: false,
      createdAfter: "2026-02-01",
      createdBefore: "2026-03-01",
      exerciseMuscles: ["chest"],
      exerciseCategories: ["push"],
      page: 4,
      perPage: 60,
    });
    const qs = serializeLibraryUrl(state);
    expect(parseLibraryUrl(qs)).toEqual(state);
  });
});

describe("libraryStateToApiParams", () => {
  it("maps scope vocab to `is_library` backend vocab", () => {
    expect(libraryStateToApiParams(defaults(), 20).is_library).toBe("true");
    expect(
      libraryStateToApiParams(defaults({ scope: "hidden" }), 20).is_library,
    ).toBe("false");
    expect(
      libraryStateToApiParams(defaults({ scope: "all" }), 20).is_library,
    ).toBe("all");
  });

  it("emits the effective per_page even when URL per_page is absent", () => {
    const params = libraryStateToApiParams(defaults(), 40);
    expect(params.per_page).toBe(40);
  });

  it("includes `sort` always (explicit, mirrors backend default)", () => {
    expect(libraryStateToApiParams(defaults(), 20).sort).toBe(
      "recently_updated",
    );
  });

  it("emits csv types when set", () => {
    const params = libraryStateToApiParams(
      defaults({ types: ["exercise", "bundle"] }),
      20,
    );
    expect(params.types).toBe("exercise,bundle");
  });
});

describe("hasAnyFilter + activeFilterCount", () => {
  it("hasAnyFilter is false for the default state", () => {
    expect(hasAnyFilter(defaults())).toBe(false);
    expect(activeFilterCount(defaults())).toBe(0);
  });

  it("hasAnyFilter is true when any filter diverges from default", () => {
    expect(hasAnyFilter(defaults({ search: "bench" }))).toBe(true);
    expect(hasAnyFilter(defaults({ scope: "hidden" }))).toBe(true);
    expect(
      hasAnyFilter(defaults({ types: ["exercise"] })),
    ).toBe(true);
  });

  it("activeFilterCount sums one per divergent field", () => {
    expect(
      activeFilterCount(
        defaults({
          search: "bench",
          types: ["exercise"],
          sort: "most_starred",
        }),
      ),
    ).toBe(3);
  });
});

describe("DEFAULT_PER_PAGE", () => {
  it("is 20 (ratified 2026-04-24)", () => {
    expect(DEFAULT_PER_PAGE).toBe(20);
  });
});
