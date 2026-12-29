/**
 * LogWorkoutDialog tests — Library + Filter Rework Phase H.7.1
 * regression gate for the workout picker migration.
 *
 * The dialog has two sections (Today's Workouts + Choose from Library).
 * These specs focus on section 2 (the migrated library-mirror picker)
 * plus a smoke test for the today's-workouts rendering path.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";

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
vi.mock("@/lib/api/workouts", () => ({
  getWorkoutCommits: vi.fn(),
}));
vi.mock("@/lib/api/activePrograms", async () => {
  return {
    getActivePrograms: vi.fn(),
    getTodayWorkout: vi.fn(),
    todayLocalDateString: () => "2026-04-24",
  };
});
const pushMock = vi.fn();
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: pushMock, replace: vi.fn() }),
}));

import { LogWorkoutDialog } from "@/components/log/LogWorkoutDialog";
import * as libraryApi from "@/lib/api/library";
import * as discoverApi from "@/lib/api/discover";
import * as lookupsApi from "@/lib/api/lookups";
import * as workoutsApi from "@/lib/api/workouts";
import * as activeProgramsApi from "@/lib/api/activePrograms";
import {
  mockAxiosResponse,
  mockDiscoverResponse,
  mockLibraryResponse,
  mockPaginatedResponse,
} from "@/__tests__/helpers/paginatedMocks";
import type { Workout } from "@/lib/types";

function makeWorkout(id: number, name: string): Workout {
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
    stars_count: 0,
    latest_commit: {
      id: 100 + id,
      hash: `abc${id}000000000000`,
      name: `${name} v1`,
      message: "",
      parent_commit_id: null,
      merge_parent_commit_id: null,
      creator: { id: 1, username: "alice" },
      blocks: [],
      created_at: "2026-04-01T00:00:00Z",
    },
    created_at: "2026-04-01T00:00:00Z",
    updated_at: "2026-04-01T00:00:00Z",
  };
}

function harness() {
  const client = new QueryClient({
    defaultOptions: {
      queries: { retry: false },
      mutations: { retry: false },
    },
  });
  function Wrapper({ children }: { children: ReactNode }) {
    return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  }
  return { Wrapper };
}

describe("LogWorkoutDialog — picker migration (H.7.1)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    pushMock.mockReset();
    vi.mocked(libraryApi.getLibrary).mockResolvedValue(
      mockLibraryResponse([
        { type: "workout", data: makeWorkout(1, "Push Day") },
      ]),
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
    vi.mocked(workoutsApi.getWorkoutCommits).mockResolvedValue(
      mockPaginatedResponse([]),
    );
    vi.mocked(activeProgramsApi.getActivePrograms).mockResolvedValue(
      mockPaginatedResponse([]),
    );
  });
  afterEach(() => {
    cleanup();
    document.body.style.overflow = "";
  });

  it("does not render when isOpen=false", () => {
    const { Wrapper } = harness();
    render(<LogWorkoutDialog isOpen={false} onCancel={() => {}} />, {
      wrapper: Wrapper,
    });
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("mounts <UnifiedFilterPanel variant='picker'> for the library picker", async () => {
    const { Wrapper } = harness();
    render(<LogWorkoutDialog isOpen={true} onCancel={() => {}} />, {
      wrapper: Wrapper,
    });
    await waitFor(() => {
      expect(
        screen.getByRole("complementary", {
          name: /log workout picker filters/i,
        }),
      ).toBeInTheDocument();
    });
    // Source tri-pill + default selection.
    expect(
      screen.getByRole("tab", { name: /my library/i }),
    ).toHaveAttribute("aria-selected", "true");
    // No muscles/categories group for workout pickers.
    expect(
      screen.queryByRole("heading", { name: /^exercise$/i }),
    ).toBeNull();
  });

  it("routes to getLibrary({types:'workout', is_library:'true'}) by default", async () => {
    const { Wrapper } = harness();
    render(<LogWorkoutDialog isOpen={true} onCancel={() => {}} />, {
      wrapper: Wrapper,
    });
    await waitFor(() => expect(libraryApi.getLibrary).toHaveBeenCalled());
    const first = vi.mocked(libraryApi.getLibrary).mock.calls[0][0]!;
    expect(first.types).toBe("workout");
    expect(first.is_library).toBe("true");
    expect(discoverApi.discover).not.toHaveBeenCalled();
  });

  it("routes to discover({types:'workout'}) when source flips to Public", async () => {
    const { Wrapper } = harness();
    render(<LogWorkoutDialog isOpen={true} onCancel={() => {}} />, {
      wrapper: Wrapper,
    });
    await waitFor(() => expect(libraryApi.getLibrary).toHaveBeenCalled());
    fireEvent.click(screen.getByRole("tab", { name: /^public$/i }));
    await waitFor(() => expect(discoverApi.discover).toHaveBeenCalled());
    expect(
      vi.mocked(discoverApi.discover).mock.calls[0][0]?.types,
    ).toBe("workout");
  });

  it("advances to the commit picker when a workout row is clicked", async () => {
    const { Wrapper } = harness();
    render(<LogWorkoutDialog isOpen={true} onCancel={() => {}} />, {
      wrapper: Wrapper,
    });
    await waitFor(() =>
      expect(screen.getByText("Push Day")).toBeInTheDocument(),
    );
    fireEvent.click(screen.getByText("Push Day"));
    // Commit picker swaps in — filter panel is hidden behind the step-2
    // render (its `enabled` flag flips to false). The library picker's
    // aria-label disappears from the tree.
    await waitFor(() => {
      expect(
        screen.queryByRole("complementary", {
          name: /log workout picker filters/i,
        }),
      ).toBeNull();
    });
  });

  /**
   * MT-189 regression — clicking "Log this" on a today's-workout row used
   * to navigate to /log/new with empty `owner=&slug=` URL params, which
   * the consumer would then forward to a malformed
   * `GET /users//workouts//commits/{id}` 404. The dialog now reads the
   * owner + slug off the today payload's `workout_commit` embed.
   */
  it("Log this on a today's-workouts row navigates with the embed's owner + slug (MT-189)", async () => {
    vi.mocked(activeProgramsApi.getActivePrograms).mockResolvedValue(
      mockPaginatedResponse([
        {
          id: 42,
          user_id: 1,
          program_commit_id: 7,
          start_date: "2026-04-24",
          end_date: null,
          repeat_forever: false,
          current_day_index: 0,
          total_days: 1,
          is_complete: false,
          program_commit: {
            id: 7,
            name: "Initial commit",
            hash: "deadbeef00000000",
            program_id: 11,
            program_name: "Test Program",
          },
          created_at: "2026-04-01T00:00:00Z",
          updated_at: "2026-04-01T00:00:00Z",
        },
      ]),
    );
    vi.mocked(activeProgramsApi.getTodayWorkout).mockResolvedValue(
      mockAxiosResponse({
        date: "2026-04-24",
        day_index: 0,
        is_rest_day: false,
        items: [
          {
            uuid: "11111111-2222-3333-4444-555555555555",
            workout_commit_id: 99,
            workout_modifier_json: null,
            workout_commit: {
              id: 99,
              name: "Initial commit",
              hash: "abc1234567890",
              workout_id: 42,
              workout_name: "Push Day Bench",
              workout_slug: "push-day-bench",
              workout_creator: { id: 7, username: "qa-user" },
              blocks: [],
            },
          },
        ],
      }),
    );

    const { Wrapper } = harness();
    render(<LogWorkoutDialog isOpen={true} onCancel={() => {}} />, {
      wrapper: Wrapper,
    });

    const logThisBtn = await screen.findByRole("button", { name: /log this/i });
    fireEvent.click(logThisBtn);

    expect(pushMock).toHaveBeenCalledTimes(1);
    const targetUrl: string = pushMock.mock.calls[0][0];
    expect(targetUrl).toMatch(/^\/log\/new\?/);
    expect(targetUrl).toContain("workout_id=42");
    expect(targetUrl).toContain("workout_commit_id=99");
    expect(targetUrl).toContain("active_program_id=42");
    expect(targetUrl).toContain("owner=qa-user");
    expect(targetUrl).toContain("slug=push-day-bench");
    // Negative assertions — the malformed empty-params shape must be gone.
    expect(targetUrl).not.toMatch(/owner=&|owner=$/);
    expect(targetUrl).not.toMatch(/slug=&|slug=$/);
  });
});
