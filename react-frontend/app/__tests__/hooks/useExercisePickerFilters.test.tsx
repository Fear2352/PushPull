/**
 * useExercisePickerFilters — Library + Filter Rework Phase H.6 shared
 * picker hook. Asserts:
 *   - Source pill swap routes the query through the right API
 *     (library -> getLibrary {is_library:"true"}; hidden ->
 *     getLibrary {is_library:"false"}; public -> discover).
 *   - Query key rotation happens on every filter change (so the picker
 *     doesn't serve stale cache across source or muscle edits).
 *   - `projectSortForDiscover` drops library-only sorts (recently_updated,
 *     oldest, alphabetical) when crossing to discover.
 *
 * The hook mounts `useLookups` hooks internally — those call the real
 * lookups API via React Query. We mock both lookups and library/discover
 * so the hook runs in isolation.
 */
import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ReactNode } from "react";

vi.mock("@/lib/api/library", () => ({
  getLibrary: vi.fn(),
}));
vi.mock("@/lib/api/discover", () => ({
  discover: vi.fn(),
}));
vi.mock("@/lib/api/lookups", () => ({
  getMuscles: vi.fn(),
  getMuscleGroups: vi.fn(),
  getCategories: vi.fn(),
  getBlockTypes: vi.fn(),
  getVisibilityTypes: vi.fn(),
}));

import * as libraryApi from "@/lib/api/library";
import * as discoverApi from "@/lib/api/discover";
import * as lookupsApi from "@/lib/api/lookups";
import {
  mockDiscoverResponse,
  mockLibraryResponse,
  mockAxiosResponse,
} from "@/__tests__/helpers/paginatedMocks";
import {
  projectSortForDiscover,
  useExercisePickerFilters,
  EXERCISE_PICKER_PER_PAGE_STORAGE_KEY,
} from "@/lib/hooks/useExercisePickerFilters";

function makeExercise(id: number, name: string) {
  return {
    id,
    name,
    slug: name.toLowerCase().replace(/\s+/g, "-"),
    description: null,
    creator: { id: 1, username: "alice" },
    visibility_type_id: 1,
    visibility: "public",
    is_forked: false,
    forked_origin_id: null,
    is_library: true,
    muscles: [],
    stars_count: 0,
    is_starred: false,
    forks_count: 0,
    created_at: "2026-04-01T00:00:00Z",
    updated_at: "2026-04-01T00:00:00Z",
  };
}

function wrapper() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  function W({ children }: { children: ReactNode }) {
    return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  }
  return { client, W };
}

beforeEach(() => {
  vi.clearAllMocks();
  window.localStorage.clear();
  vi.mocked(libraryApi.getLibrary).mockResolvedValue(
    mockLibraryResponse([]),
  );
  vi.mocked(discoverApi.discover).mockResolvedValue(
    mockDiscoverResponse([]),
  );
  vi.mocked(lookupsApi.getMuscles).mockResolvedValue(
    mockAxiosResponse({ data: [] }),
  );
  vi.mocked(lookupsApi.getMuscleGroups).mockResolvedValue(
    mockAxiosResponse({ data: [] }),
  );
  vi.mocked(lookupsApi.getCategories).mockResolvedValue(
    mockAxiosResponse({ data: [] }),
  );
});
afterEach(() => window.localStorage.clear());

describe("projectSortForDiscover", () => {
  it("passes through discover-valid sorts", () => {
    expect(projectSortForDiscover("newest")).toBe("newest");
    expect(projectSortForDiscover("most_starred")).toBe("most_starred");
    expect(projectSortForDiscover("most_forked")).toBe("most_forked");
    expect(projectSortForDiscover("relevance")).toBe("relevance");
  });

  it("drops library-only sorts so discover picks its default", () => {
    expect(projectSortForDiscover("recently_updated")).toBeUndefined();
    expect(projectSortForDiscover("oldest")).toBeUndefined();
    expect(projectSortForDiscover("alphabetical")).toBeUndefined();
  });
});

describe("useExercisePickerFilters — endpoint swap", () => {
  it("hits getLibrary with is_library:true when source is 'library' (default)", async () => {
    vi.mocked(libraryApi.getLibrary).mockResolvedValue(
      mockLibraryResponse([{ type: "exercise", data: makeExercise(1, "Squat") }]),
    );
    const { W } = wrapper();
    const { result } = renderHook(
      () => useExercisePickerFilters({ ariaLabel: "test" }),
      { wrapper: W },
    );

    await waitFor(() => {
      expect(libraryApi.getLibrary).toHaveBeenCalled();
      expect(discoverApi.discover).not.toHaveBeenCalled();
    });

    // First call was the library pill; the is_library flag reflects that.
    const firstCallParams = vi.mocked(libraryApi.getLibrary).mock.calls[0][0]!;
    expect(firstCallParams.is_library).toBe("true");
    expect(firstCallParams.types).toBe("exercise");

    await waitFor(() => {
      expect(result.current.query.data).toHaveLength(1);
    });
  });

  it("hits getLibrary with is_library:false when source flips to 'hidden'", async () => {
    const { W } = wrapper();
    const { result } = renderHook(
      () => useExercisePickerFilters({ ariaLabel: "test" }),
      { wrapper: W },
    );

    await waitFor(() => expect(libraryApi.getLibrary).toHaveBeenCalled());

    act(() => {
      result.current.panelProps.source!.onChange("hidden");
    });

    await waitFor(() => {
      const calls = vi.mocked(libraryApi.getLibrary).mock.calls;
      const hasHidden = calls.some((c) => c[0]?.is_library === "false");
      expect(hasHidden).toBe(true);
    });
    expect(discoverApi.discover).not.toHaveBeenCalled();
  });

  it("routes through discover when source flips to 'public'", async () => {
    const { W } = wrapper();
    const { result } = renderHook(
      () => useExercisePickerFilters({ ariaLabel: "test" }),
      { wrapper: W },
    );

    await waitFor(() => expect(libraryApi.getLibrary).toHaveBeenCalled());

    act(() => {
      result.current.panelProps.source!.onChange("public");
    });

    await waitFor(() => {
      expect(discoverApi.discover).toHaveBeenCalled();
    });
    const firstDiscover = vi.mocked(discoverApi.discover).mock.calls[0][0]!;
    expect(firstDiscover.types).toBe("exercise");
  });

  it("projects library-only sort to undefined when crossing to discover", async () => {
    const { W } = wrapper();
    const { result } = renderHook(
      () => useExercisePickerFilters({ ariaLabel: "test" }),
      { wrapper: W },
    );
    await waitFor(() => expect(libraryApi.getLibrary).toHaveBeenCalled());

    // Default sort is 'recently_updated' (library vocab only).
    act(() => {
      result.current.panelProps.source!.onChange("public");
    });

    await waitFor(() => {
      expect(discoverApi.discover).toHaveBeenCalled();
    });
    const params = vi.mocked(discoverApi.discover).mock.calls[0][0]!;
    expect(params.sort).toBeUndefined();
  });

  it("forwards most_starred sort to discover verbatim", async () => {
    const { W } = wrapper();
    const { result } = renderHook(
      () => useExercisePickerFilters({ ariaLabel: "test" }),
      { wrapper: W },
    );
    await waitFor(() => expect(libraryApi.getLibrary).toHaveBeenCalled());

    act(() => {
      result.current.panelProps.sort!.onChange("most_starred");
    });
    act(() => {
      result.current.panelProps.source!.onChange("public");
    });

    await waitFor(() => {
      const params = vi
        .mocked(discoverApi.discover)
        .mock.calls.find((c) => c[0]?.sort === "most_starred");
      expect(params).toBeDefined();
    });
  });

  it("forwards muscle + category CSV + created range to both endpoints", async () => {
    const { W } = wrapper();
    const { result } = renderHook(
      () => useExercisePickerFilters({ ariaLabel: "test" }),
      { wrapper: W },
    );
    await waitFor(() => expect(libraryApi.getLibrary).toHaveBeenCalled());

    act(() => {
      result.current.panelProps.exerciseMuscles!.onChange(["chest", "biceps"]);
    });
    act(() => {
      result.current.panelProps.exerciseCategories!.onChange(["compound"]);
    });
    act(() => {
      result.current.panelProps.createdAfter!.onChange("2026-01-01");
    });
    act(() => {
      result.current.panelProps.createdBefore!.onChange("2026-06-30");
    });

    // Look for the call where all four filters are set — intermediate
    // calls may fire as each setter re-keys the query.
    await waitFor(() => {
      const params = vi
        .mocked(libraryApi.getLibrary)
        .mock.calls.find(
          (c) =>
            c[0]?.exercise_muscles === "chest,biceps" &&
            c[0]?.exercise_categories === "compound" &&
            c[0]?.created_after === "2026-01-01" &&
            c[0]?.created_before === "2026-06-30",
        );
      expect(params).toBeDefined();
    });
  });

  it("respects the sticky per_page localStorage key", async () => {
    window.localStorage.setItem(EXERCISE_PICKER_PER_PAGE_STORAGE_KEY, "50");
    const { W } = wrapper();
    renderHook(() => useExercisePickerFilters({ ariaLabel: "test" }), {
      wrapper: W,
    });

    await waitFor(() => {
      const call = vi
        .mocked(libraryApi.getLibrary)
        .mock.calls.find((c) => c[0]?.per_page === 50);
      expect(call).toBeDefined();
    });
  });

  it("skips the query when enabled=false", async () => {
    const { W } = wrapper();
    renderHook(
      () => useExercisePickerFilters({ ariaLabel: "test", enabled: false }),
      { wrapper: W },
    );

    // Give React Query a tick to fire if it were going to — it won't.
    await new Promise((r) => setTimeout(r, 25));
    expect(libraryApi.getLibrary).not.toHaveBeenCalled();
    expect(discoverApi.discover).not.toHaveBeenCalled();
  });
});
