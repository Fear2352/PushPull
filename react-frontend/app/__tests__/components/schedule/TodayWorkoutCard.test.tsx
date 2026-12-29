import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

vi.mock("@/lib/api/activePrograms", () => ({
  getTodayWorkout: vi.fn(),
  todayLocalDateString: vi.fn(() => "2026-04-05"),
}));

import { TodayWorkoutCard } from "@/components/schedule/TodayWorkoutCard";
import * as apApi from "@/lib/api/activePrograms";
import { mockAxiosResponse } from "@/__tests__/helpers/paginatedMocks";
import type { TodayWorkoutResponse, UserActiveProgram } from "@/lib/types";

function ap(overrides: Partial<UserActiveProgram> = {}): UserActiveProgram {
  return {
    id: 1,
    user_id: 1,
    program_commit_id: 10,
    start_date: "2026-04-01",
    end_date: null,
    repeat_forever: false,
    current_day_index: 2,
    total_days: 7,
    is_complete: false,
    program_commit: {
      id: 10,
      name: "Initial commit",
      hash: "abcdef1234567890",
      program_id: 100,
      program_name: "Push Pull Legs",
    },
    created_at: "2026-04-01T00:00:00Z",
    updated_at: "2026-04-01T00:00:00Z",
    ...overrides,
  };
}

function mockToday(data: TodayWorkoutResponse) {
  vi.mocked(apApi.getTodayWorkout).mockResolvedValue(mockAxiosResponse(data));
}

function harness() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  function Wrapper({ children }: { children: React.ReactNode }) {
    return (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    );
  }
  return { Wrapper };
}

describe("TodayWorkoutCard", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });
  afterEach(() => {
    cleanup();
  });

  it("renders the program name and day count header", async () => {
    mockToday({
      date: "2026-04-08",
      day_index: 2,
      is_rest_day: false,
      items: [],
    });
    const { Wrapper } = harness();
    render(<TodayWorkoutCard activeProgram={ap()} />, { wrapper: Wrapper });
    expect(
      await screen.findByRole("heading", { level: 3, name: /Push Pull Legs/i })
    ).toBeInTheDocument();
    expect(screen.getByText(/Day 3 of 7/i)).toBeInTheDocument();
  });

  it("shows a rest day message when the day is a rest day", async () => {
    mockToday({
      date: "2026-04-08",
      day_index: 1,
      is_rest_day: true,
      items: [],
    });
    const { Wrapper } = harness();
    render(<TodayWorkoutCard activeProgram={ap()} />, { wrapper: Wrapper });
    expect(await screen.findByText(/Rest day/i)).toBeInTheDocument();
  });

  it("renders each prescribed workout with a Start Logging link", async () => {
    mockToday({
      date: "2026-04-08",
      day_index: 0,
      is_rest_day: false,
      items: [
        {
          uuid: "item-uuid-1",
          workout_commit_id: 55,
          workout_modifier_json: null,
          workout_commit: {
            id: 55,
            name: "v2",
            hash: "deadbeef",
            workout_id: 7,
            workout_name: "Heavy Upper",
            workout_slug: "heavy-upper",
            workout_creator: { id: 42, username: "alice" },
            blocks: [
              {
                uuid: "b1",
                block_type_id: 1,
                block_type: "straight_set",
                order_index: 0,
                sets: 3,
                rest_after_round_seconds: 90,
                exercises: [],
                children: [],
              },
              {
                uuid: "b2",
                block_type_id: 1,
                block_type: "straight_set",
                order_index: 1,
                sets: 3,
                rest_after_round_seconds: 90,
                exercises: [],
                children: [],
              },
            ],
          },
        },
      ],
    });
    const { Wrapper } = harness();
    render(<TodayWorkoutCard activeProgram={ap()} />, { wrapper: Wrapper });
    expect(await screen.findByText("Heavy Upper")).toBeInTheDocument();
    expect(screen.getByText("2 blocks")).toBeInTheDocument();
    const link = screen.getByRole("link", { name: /Start Logging/i });
    // MT-147: include owner + slug + workout_id + active_program_id so the log
    // editor hydrates from the workout commit instead of falling through to
    // ad-hoc.
    expect(link).toHaveAttribute(
      "href",
      "/log/new?workout_commit_id=55&workout_id=7&owner=alice&slug=heavy-upper&active_program_id=1",
    );
  });

  it("renders the 'program complete' fallback when day_index is null", async () => {
    mockToday({
      date: "2026-04-08",
      day_index: null,
      day: null,
      message: "Program complete. Activate a new one to keep going.",
    });
    const { Wrapper } = harness();
    render(<TodayWorkoutCard activeProgram={ap()} />, { wrapper: Wrapper });
    expect(
      await screen.findByText(/Program complete\. Activate a new one/i)
    ).toBeInTheDocument();
  });

  it("renders an error message when the today fetch fails", async () => {
    vi.mocked(apApi.getTodayWorkout).mockRejectedValue(new Error("boom"));
    const { Wrapper } = harness();
    render(<TodayWorkoutCard activeProgram={ap()} />, { wrapper: Wrapper });
    expect(
      await screen.findByText(/Couldn't load today's workout/i)
    ).toBeInTheDocument();
  });

  it("wraps long workout names in a min-width:0 flex container so the ellipsis engages without overlapping the Start Logging button (MT-37)", async () => {
    mockToday({
      date: "2026-04-08",
      day_index: 0,
      is_rest_day: false,
      items: [
        {
          uuid: "item-uuid-long",
          workout_commit_id: 99,
          workout_modifier_json: null,
          workout_commit: {
            id: 99,
            name: "v1",
            workout_id: 9,
            workout_name: "Seeder: Workout #021 — very very long name",
            blocks: [],
          },
        },
      ],
    });
    const { Wrapper } = harness();
    render(<TodayWorkoutCard activeProgram={ap()} />, { wrapper: Wrapper });
    const name = await screen.findByText(
      /Seeder: Workout #021 — very very long name/i,
    );
    const wrapper = name.parentElement;
    expect(wrapper).not.toBeNull();
    expect(wrapper).toHaveClass("today-workout-card-item-text");
  });
});
