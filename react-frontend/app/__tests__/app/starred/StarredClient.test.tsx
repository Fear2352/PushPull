import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  render,
  screen,
  cleanup,
  fireEvent,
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

// Starred's role-badge wiring (Phase 27.1) reads the viewer id via
// useAuth. Mock a deterministic qa-user so the OWNER-badge branch is
// exercised without pulling in the real AuthProvider.
vi.mock("@/lib/context/AuthContext", () => ({
  useAuth: () => ({
    user: {
      id: 1,
      username: "qa-user",
      email: "qa@pushpull.local",
      email_verified_at: "2026-01-01T00:00:00Z",
      bio: null,
    },
    loading: false,
    updateUser: vi.fn(),
    login: vi.fn(),
    logout: vi.fn(),
    register: vi.fn(),
  }),
}));

vi.mock("@/lib/api/stars", () => ({
  getStarredAssets: vi.fn(),
}));
vi.mock("@/lib/api/exercises", () => ({
  starExercise: vi.fn(),
  unstarExercise: vi.fn(),
}));
vi.mock("@/lib/api/bundles", () => ({
  starBundle: vi.fn(),
  unstarBundle: vi.fn(),
}));
vi.mock("@/lib/api/workouts", () => ({
  starWorkout: vi.fn(),
  unstarWorkout: vi.fn(),
}));
vi.mock("@/lib/api/programs", () => ({
  starProgram: vi.fn(),
  unstarProgram: vi.fn(),
}));

const toastSuccess = vi.fn();
const toastError = vi.fn();
vi.mock("sonner", () => ({
  toast: {
    success: (msg: string, opts?: { action?: { onClick?: () => void } }) =>
      toastSuccess(msg, opts),
    error: (msg: string) => toastError(msg),
  },
}));

import StarredPage from "@/app/(app)/starred/page";
import * as starsApi from "@/lib/api/stars";
import * as exercisesApi from "@/lib/api/exercises";
import { mockAxiosResponse } from "@/__tests__/helpers/paginatedMocks";
import type { StarredAssetsResponse, StarredItem } from "@/lib/api/stars";

function exerciseStar(id: number, name: string): StarredItem {
  return {
    starred_at: "2026-04-09T00:00:00Z",
    type: "exercise",
    item: {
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
      stars_count: 5,
      is_starred: true,
      created_at: "2026-04-01T00:00:00Z",
      updated_at: "2026-04-01T00:00:00Z",
    },
  };
}

// Starred uses a bespoke `{data, meta, links}` wire envelope distinct from
// PaginatedResponse<T> — see reference_paginated_envelope_contract §
// Exceptions. The meta fields below are the canonical StarredAssetsResponse
// shape, not a generic paginator literal Phase 4 would replace with the
// mockPaginatedResponse helper.
function pageOf(items: StarredItem[], current = 1, last = 1): StarredAssetsResponse {
  return {
    data: items,
    meta: { current_page: current, last_page: last, per_page: 20, total: items.length },
    links: { next: null, prev: null },
  };
}

function harness() {
  const client = new QueryClient({
    defaultOptions: {
      queries: { retry: false, staleTime: 0 },
      mutations: { retry: false },
    },
  });
  function Wrapper({ children }: { children: React.ReactNode }) {
    return (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    );
  }
  return Wrapper;
}

describe("StarredPage", () => {
  beforeEach(() => {
    urlSearch = "";
    replaceMock.mockClear();
    toastSuccess.mockClear();
    toastError.mockClear();
    vi.clearAllMocks();
    vi.mocked(starsApi.getStarredAssets).mockResolvedValue(
      mockAxiosResponse(pageOf([]))
    );
  });
  afterEach(() => {
    cleanup();
    document.body.style.overflow = "";
  });

  it("renders the empty state when no stars exist", async () => {
    const Wrapper = harness();
    render(<StarredPage />, { wrapper: Wrapper });

    expect(
      await screen.findByRole("heading", { name: /No starred assets/i })
    ).toBeInTheDocument();
  });

  it("renders one card per starred item", async () => {
    vi.mocked(starsApi.getStarredAssets).mockResolvedValue(
      mockAxiosResponse(
        pageOf([exerciseStar(1, "Bench Press"), exerciseStar(2, "Squat")])
      )
    );

    const Wrapper = harness();
    render(<StarredPage />, { wrapper: Wrapper });

    expect(
      await screen.findByRole("link", { name: /Bench Press/i })
    ).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Squat/i })).toBeInTheDocument();
  });

  it("filters by type via the chip → URL → API param flow", async () => {
    const Wrapper = harness();
    render(<StarredPage />, { wrapper: Wrapper });

    // Phase F: the starred page mounts <UnifiedFilterPanel>; type chips
    // are rendered as `role="checkbox"` buttons with `aria-checked`.
    // Default state selects all 4 types; clicking "Bundles" toggles it
    // off so the remaining 3 (exercise / workout / program) flow
    // through to the backend as a comma-separated `type=` param.
    fireEvent.click(
      screen.getByRole("checkbox", { name: /Bundles/i, checked: true })
    );

    await waitFor(() => {
      expect(replaceMock).toHaveBeenCalled();
    });
    expect(urlSearch).toBe("type=exercise%2Cworkout%2Cprogram");

    cleanup();
    render(<StarredPage />, { wrapper: Wrapper });

    await waitFor(() => {
      expect(starsApi.getStarredAssets).toHaveBeenCalledWith(
        expect.objectContaining({ type: "exercise,workout,program" })
      );
    });
  });

  it("optimistically removes the card on unstar and shows the Undo toast", async () => {
    vi.mocked(starsApi.getStarredAssets).mockResolvedValue(
      mockAxiosResponse(pageOf([exerciseStar(1, "Bench Press")]))
    );
    vi.mocked(exercisesApi.unstarExercise).mockResolvedValue({} as never);

    const Wrapper = harness();
    render(<StarredPage />, { wrapper: Wrapper });

    expect(
      await screen.findByRole("link", { name: /Bench Press/i })
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /Unstar Bench Press/i }));

    await waitFor(() => {
      expect(exercisesApi.unstarExercise).toHaveBeenCalledWith("alice", "bench-press");
    });
    await waitFor(() => {
      expect(toastSuccess).toHaveBeenCalledWith(
        "Unstarred",
        expect.objectContaining({
          action: expect.objectContaining({ label: "Undo" }),
        })
      );
    });
  });

  it("rolls back the optimistic removal on unstar failure", async () => {
    vi.mocked(starsApi.getStarredAssets).mockResolvedValue(
      mockAxiosResponse(pageOf([exerciseStar(1, "Bench Press")]))
    );
    vi.mocked(exercisesApi.unstarExercise).mockRejectedValue(
      new Error("network down")
    );

    const Wrapper = harness();
    render(<StarredPage />, { wrapper: Wrapper });

    expect(
      await screen.findByRole("link", { name: /Bench Press/i })
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Unstar Bench Press/i }));

    await waitFor(() => {
      expect(toastError).toHaveBeenCalled();
    });
    // Card should still be visible — rollback re-set the cache.
    expect(screen.getByRole("link", { name: /Bench Press/i })).toBeInTheDocument();
  });

  it("triggers re-star when the user clicks the Undo action", async () => {
    vi.mocked(starsApi.getStarredAssets).mockResolvedValue(
      mockAxiosResponse(pageOf([exerciseStar(1, "Bench Press")]))
    );
    vi.mocked(exercisesApi.unstarExercise).mockResolvedValue({} as never);
    vi.mocked(exercisesApi.starExercise).mockResolvedValue({} as never);

    const Wrapper = harness();
    render(<StarredPage />, { wrapper: Wrapper });
    fireEvent.click(
      await screen.findByRole("button", { name: /Unstar Bench Press/i })
    );

    await waitFor(() => {
      expect(toastSuccess).toHaveBeenCalled();
    });

    // Pull the action callback from the toast call and invoke it.
    const opts = toastSuccess.mock.calls[0]?.[1] as
      | { action?: { onClick?: () => void } }
      | undefined;
    opts?.action?.onClick?.();

    await waitFor(() => {
      expect(exercisesApi.starExercise).toHaveBeenCalledWith("alice", "bench-press");
    });
  });
});
