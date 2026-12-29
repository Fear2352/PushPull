import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

vi.mock("@/lib/api/activePrograms", () => ({
  getActivePrograms: vi.fn(),
  getAggregateSchedule: vi.fn(),
  getTodayWorkout: vi.fn(),
  todayLocalDateString: vi.fn(() => "2026-04-05"),
}));

import SchedulePage from "@/app/(app)/schedule/page";
import * as apApi from "@/lib/api/activePrograms";
import {
  mockAxiosResponse,
  mockPaginatedResponse,
} from "@/__tests__/helpers/paginatedMocks";
import type { UserActiveProgram } from "@/lib/types";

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

describe("SchedulePage", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(apApi.getAggregateSchedule).mockResolvedValue(
      mockAxiosResponse({ data: [] })
    );
    vi.mocked(apApi.getTodayWorkout).mockResolvedValue(
      mockAxiosResponse({
        date: "2026-04-08",
        day_index: 0,
        is_rest_day: false,
        items: [],
      })
    );
  });
  afterEach(() => {
    cleanup();
  });

  it("renders the Schedule header with a Manage Programs link", async () => {
    vi.mocked(apApi.getActivePrograms).mockResolvedValue(
      mockPaginatedResponse<UserActiveProgram>([], { per_page: 100 })
    );
    const { Wrapper } = harness();
    render(<SchedulePage />, { wrapper: Wrapper });
    expect(
      await screen.findByRole("heading", { level: 1, name: /Schedule/i })
    ).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: /Manage Programs/i })
    ).toHaveAttribute("href", "/active-programs");
  });

  it("renders an empty state when no programs are active", async () => {
    vi.mocked(apApi.getActivePrograms).mockResolvedValue(
      mockPaginatedResponse<UserActiveProgram>([], { per_page: 100 })
    );
    const { Wrapper } = harness();
    render(<SchedulePage />, { wrapper: Wrapper });
    expect(
      await screen.findByRole("heading", { level: 2, name: /No active programs/i })
    ).toBeInTheDocument();
  });

  it("renders a TodayWorkoutCard per active program and the calendar", async () => {
    vi.mocked(apApi.getActivePrograms).mockResolvedValue(
      mockPaginatedResponse<UserActiveProgram>(
        [
          ap(),
          ap({
            id: 2,
            program_commit: {
              ...ap().program_commit!,
              program_id: 200,
              program_name: "5/3/1",
            },
          }),
        ],
        { per_page: 100 }
      )
    );
    const { Wrapper } = harness();
    render(<SchedulePage />, { wrapper: Wrapper });
    expect(
      await screen.findByRole("heading", { level: 3, name: /Push Pull Legs/i })
    ).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { level: 3, name: /5\/3\/1/i })
    ).toBeInTheDocument();
    // The MonthCalendar renders as role="grid".
    expect(screen.getByRole("grid")).toBeInTheDocument();
  });
});
