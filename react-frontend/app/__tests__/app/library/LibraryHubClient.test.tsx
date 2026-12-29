import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

let urlSearch = "";
const replaceMock = vi.fn((href: string) => {
  urlSearch = href.startsWith("?") ? href.slice(1) : href;
});

vi.mock("next/navigation", () => ({
  useRouter: () => ({
    push: vi.fn(),
    back: vi.fn(),
    replace: replaceMock,
  }),
  useSearchParams: () => new URLSearchParams(urlSearch),
}));

vi.mock("@/lib/api/library", () => ({
  getLibrary: vi.fn(),
}));

vi.mock("@/lib/hooks/useLookups", () => ({
  useMuscles: () => ({ data: [{ id: 1, name: "Chest" }] }),
  useMuscleGroups: () => ({ data: [{ id: 10, name: "Push" }] }),
  useCategories: () => ({ data: [{ id: 20, name: "Strength" }] }),
}));

vi.mock("@/lib/context/AuthContext", () => ({
  useAuth: () => ({
    user: { id: 42, username: "alice" },
    loading: false,
    login: vi.fn(),
    logout: vi.fn(),
    register: vi.fn(),
  }),
}));

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));

import LibraryPage from "@/app/(app)/library/page";
import {
  PER_PAGE_STORAGE_KEY,
} from "@/app/(app)/library/LibraryHubClient";
import * as libraryApi from "@/lib/api/library";
import {
  mockLibraryResponse,
} from "@/__tests__/helpers/paginatedMocks";
import type { Exercise, Workout } from "@/lib/types";
import type { LibraryItem } from "@/lib/types/librarySchema";

function exerciseItem(overrides: Partial<Exercise> = {}): LibraryItem {
  return {
    type: "exercise",
    data: {
      id: 101,
      name: "Bench Press",
      slug: "bench-press",
      description: null,
      creator: { id: 42, username: "alice" },
      visibility_type_id: 1,
      visibility: "public",
      is_forked: false,
      forked_origin_id: null,
      is_library: true,
      muscles: [],
      stars_count: 2,
      is_starred: false,
      forks_count: 0,
      created_at: "2026-04-10T00:00:00Z",
      updated_at: "2026-04-10T00:00:00Z",
      ...overrides,
    } as Exercise,
  };
}

function workoutItem(overrides: Partial<Workout> = {}): LibraryItem {
  return {
    type: "workout",
    data: {
      id: 201,
      name: "Push Day",
      slug: "push-day",
      description: null,
      creator: { id: 42, username: "alice" },
      visibility_type_id: 1,
      visibility: "public",
      is_forked: false,
      forked_origin_id: null,
      is_library: true,
      stars_count: 1,
      is_starred: false,
      forks_count: 0,
      created_at: "2026-04-11T00:00:00Z",
      updated_at: "2026-04-12T00:00:00Z",
      ...overrides,
    } as Workout,
  };
}

function renderHub() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <LibraryPage />
    </QueryClientProvider>,
  );
}

const mockedGetLibrary = vi.mocked(libraryApi.getLibrary);

beforeEach(() => {
  urlSearch = "";
  replaceMock.mockClear();
  mockedGetLibrary.mockReset();
  window.localStorage.clear();
});

afterEach(() => cleanup());

describe("LibraryHubClient", () => {
  it("reads URL filters and sends them as API params", async () => {
    urlSearch = new URLSearchParams({
      search: "bench",
      types: "exercise",
      sort: "most_starred",
      page: "2",
      per_page: "50",
    }).toString();
    mockedGetLibrary.mockResolvedValue(
      mockLibraryResponse([exerciseItem()], { page: 2, per_page: 50, total: 60 }),
    );

    renderHub();

    await waitFor(() => expect(mockedGetLibrary).toHaveBeenCalledTimes(1));
    const passed = mockedGetLibrary.mock.calls[0][0];
    expect(passed?.search).toBe("bench");
    expect(passed?.types).toBe("exercise");
    expect(passed?.sort).toBe("most_starred");
    expect(passed?.page).toBe(2);
    expect(passed?.per_page).toBe(50);
    expect(passed?.is_library).toBe("true");
  });

  it("defaults per_page to 20 (ratified 2026-04-24)", async () => {
    mockedGetLibrary.mockResolvedValue(
      mockLibraryResponse([exerciseItem()], { per_page: 20, total: 1 }),
    );
    renderHub();
    await waitFor(() => expect(mockedGetLibrary).toHaveBeenCalled());
    expect(mockedGetLibrary.mock.calls[0][0]?.per_page).toBe(20);
  });

  it("uses localStorage per-page when URL is absent", async () => {
    window.localStorage.setItem(PER_PAGE_STORAGE_KEY, "40");
    mockedGetLibrary.mockResolvedValue(
      mockLibraryResponse([], { per_page: 40, total: 0 }),
    );
    renderHub();
    await waitFor(() => {
      const calls = mockedGetLibrary.mock.calls;
      const matched = calls.find((c) => c[0]?.per_page === 40);
      expect(matched).toBeTruthy();
    });
  });

  it("changing per-page writes to localStorage, updates URL, and resets page to 1", async () => {
    urlSearch = "page=3";
    mockedGetLibrary.mockResolvedValue(
      mockLibraryResponse([exerciseItem()], {
        page: 3,
        per_page: 20,
        total: 100,
      }),
    );
    renderHub();
    // Wait for the first Pagination to mount (only renders when total>0).
    // Phase 57.4 — per-page picker is now `<Select role="combobox">`, not a
    // native `<select>`. Open the trigger then click the option.
    await screen.findAllByRole("combobox", { name: "Items per page" });

    const trigger = screen.getAllByRole("combobox", {
      name: "Items per page",
    })[0];
    fireEvent.click(trigger);
    fireEvent.click(screen.getByRole("option", { name: "50" }));

    await waitFor(() => {
      expect(window.localStorage.getItem(PER_PAGE_STORAGE_KEY)).toBe("50");
    });
    // URL should no longer have page=3 (reset to 1 is canonicalised as omitted).
    expect(replaceMock).toHaveBeenCalled();
    const last = replaceMock.mock.calls.at(-1)![0] as string;
    expect(last).toContain("per_page=50");
    expect(last).not.toContain("page=3");
  });

  it("changing a filter resets page to 1", async () => {
    urlSearch = "page=2";
    mockedGetLibrary.mockResolvedValue(
      mockLibraryResponse([workoutItem()], {
        page: 2,
        per_page: 20,
        total: 40,
      }),
    );
    renderHub();
    await waitFor(() => expect(mockedGetLibrary).toHaveBeenCalled());

    const workoutsChip = await screen.findByRole("checkbox", {
      name: "Workouts",
    });
    fireEvent.click(workoutsChip);

    await waitFor(() => {
      const last = replaceMock.mock.calls.at(-1)![0] as string;
      expect(last).toContain("types=workout");
      expect(last).not.toContain("page=2");
    });
  });

  it("renders the unfiltered empty state when total=0 and no filter is set", async () => {
    mockedGetLibrary.mockResolvedValue(
      mockLibraryResponse([], { per_page: 20, total: 0 }),
    );
    renderHub();
    await screen.findByText("No repos in your library");
  });

  it("renders the filtered empty state when total=0 and a filter is set", async () => {
    urlSearch = "search=nothing";
    mockedGetLibrary.mockResolvedValue(
      mockLibraryResponse([], { per_page: 20, total: 0 }),
    );
    renderHub();
    await screen.findByText("No repos match your filters");
  });

  it("renders the 'hidden' empty state when scope=hidden and no results", async () => {
    urlSearch = "is_library=hidden";
    mockedGetLibrary.mockResolvedValue(
      mockLibraryResponse([], { per_page: 20, total: 0 }),
    );
    renderHub();
    await screen.findByText("No hidden repos");
  });

  it("renders RepoRow items for each library entry", async () => {
    mockedGetLibrary.mockResolvedValue(
      mockLibraryResponse(
        [
          exerciseItem({ name: "Bench Press" }),
          workoutItem({ name: "Push Day" }),
        ],
        { per_page: 20, total: 2 },
      ),
    );
    renderHub();

    await screen.findByText("Bench Press");
    expect(screen.getByText("Push Day")).toBeTruthy();
  });

  it("Pagination renders twice (top + bottom) when total > 0", async () => {
    mockedGetLibrary.mockResolvedValue(
      mockLibraryResponse([exerciseItem()], {
        per_page: 20,
        total: 1,
      }),
    );
    renderHub();
    await waitFor(() => {
      const selects = screen.getAllByLabelText("Items per page");
      expect(selects.length).toBe(2);
    });
  });

  it("renders the error branch when getLibrary throws (ApiShapeError path)", async () => {
    mockedGetLibrary.mockRejectedValue(new Error("shape mismatch"));
    renderHub();
    await waitFor(() => {
      expect(
        screen.getByRole("alert").textContent,
      ).toMatch(/Couldn.t load your library/);
    });
  });
});
