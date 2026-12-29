import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  render,
  screen,
  cleanup,
  fireEvent,
  waitFor,
} from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

vi.mock("@/lib/api/activePrograms", () => ({
  getAggregateSchedule: vi.fn(),
}));

import {
  MonthCalendar,
  buildMonthGrid,
  toIsoDate,
  assignProgramColors,
} from "@/components/schedule/MonthCalendar";
import * as apApi from "@/lib/api/activePrograms";
import { mockAxiosResponse } from "@/__tests__/helpers/paginatedMocks";
import type { ScheduleDayEntry } from "@/lib/types";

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

function mockSchedule(entries: ScheduleDayEntry[]) {
  vi.mocked(apApi.getAggregateSchedule).mockResolvedValue(
    mockAxiosResponse({ data: entries })
  );
}

describe("buildMonthGrid", () => {
  it("returns 42 days starting on the Sunday on or before the 1st", () => {
    // 2026-04-01 is a Wednesday. The preceding Sunday is 2026-03-29.
    const grid = buildMonthGrid(new Date(2026, 3, 1));
    expect(grid).toHaveLength(42);
    expect(toIsoDate(grid[0])).toBe("2026-03-29");
    expect(toIsoDate(grid[41])).toBe("2026-05-09");
  });

  it("returns the correct grid for a month that begins on a Sunday", () => {
    // 2027-08-01 is a Sunday.
    const grid = buildMonthGrid(new Date(2027, 7, 1));
    expect(grid).toHaveLength(42);
    expect(toIsoDate(grid[0])).toBe("2027-08-01");
  });
});

describe("assignProgramColors", () => {
  it("assigns one color per program id, deterministic order", () => {
    const colors = assignProgramColors([
      { date: "2026-04-01", day_index: 0, is_rest_day: false, active_program_id: 7 },
      { date: "2026-04-02", day_index: 1, is_rest_day: true, active_program_id: 7 },
      { date: "2026-04-03", day_index: 2, is_rest_day: false, active_program_id: 9 },
    ]);
    expect(colors.size).toBe(2);
    expect(colors.get(7)).toBeTruthy();
    expect(colors.get(9)).toBeTruthy();
    expect(colors.get(7)).not.toBe(colors.get(9));
  });

  it("skips entries with no active_program_id", () => {
    const colors = assignProgramColors([
      { date: "2026-04-01", day_index: 0, is_rest_day: false },
    ]);
    expect(colors.size).toBe(0);
  });
});

describe("MonthCalendar", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockSchedule([]);
  });
  afterEach(() => {
    cleanup();
  });

  it("renders the month label and 42 day cells", async () => {
    const { Wrapper } = harness();
    render(<MonthCalendar initialDate={new Date(2026, 3, 15)} />, {
      wrapper: Wrapper,
    });
    expect(
      await screen.findByRole("heading", { level: 2, name: /April 2026/i })
    ).toBeInTheDocument();
    expect(screen.getAllByRole("gridcell")).toHaveLength(42);
  });

  it("navigates to the previous and next month with the arrow buttons", async () => {
    const { Wrapper } = harness();
    render(<MonthCalendar initialDate={new Date(2026, 3, 15)} />, {
      wrapper: Wrapper,
    });
    expect(
      await screen.findByRole("heading", { level: 2, name: /April 2026/i })
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /Previous month/i }));
    expect(
      await screen.findByRole("heading", { level: 2, name: /March 2026/i })
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /Next month/i }));
    fireEvent.click(screen.getByRole("button", { name: /Next month/i }));
    expect(
      await screen.findByRole("heading", { level: 2, name: /May 2026/i })
    ).toBeInTheDocument();
  });

  it("renders a detail row when a scheduled day is clicked", async () => {
    mockSchedule([
      {
        date: "2026-04-15",
        day_index: 0,
        is_rest_day: false,
        active_program_id: 1,
        program_name: "Push Pull Legs",
        items: [
          {
            uuid: "u1",
            workout_commit_id: 55,
            workout_modifier_json: null,
            workout_commit: {
              id: 55,
              name: "v1",
              workout_id: 7,
              workout_name: "Heavy Upper",
            },
          },
        ],
      },
    ]);
    const { Wrapper } = harness();
    render(<MonthCalendar initialDate={new Date(2026, 3, 15)} />, {
      wrapper: Wrapper,
    });
    // Wait for the schedule data to be applied to the grid.
    await waitFor(() => {
      expect(apApi.getAggregateSchedule).toHaveBeenCalled();
    });
    const day15Cell = screen
      .getAllByRole("gridcell")
      .find((el) => el.textContent?.startsWith("15"));
    expect(day15Cell).toBeTruthy();
    fireEvent.click(day15Cell!);
    expect(
      await screen.findByRole("heading", { level: 3, name: /2026-04-15/ })
    ).toBeInTheDocument();
    expect(screen.getByText("Heavy Upper")).toBeInTheDocument();
  });

  it("shows a 'Nothing scheduled' message for a day with no entries", async () => {
    const { Wrapper } = harness();
    render(<MonthCalendar initialDate={new Date(2026, 3, 15)} />, {
      wrapper: Wrapper,
    });
    const cells = await screen.findAllByRole("gridcell");
    // Click some middle cell that definitely has no data.
    fireEvent.click(cells[10]);
    expect(
      await screen.findByText(/Nothing scheduled for this day/i)
    ).toBeInTheDocument();
  });

  it("counts modifiers in the detail row", async () => {
    mockSchedule([
      {
        date: "2026-04-10",
        day_index: 0,
        is_rest_day: false,
        active_program_id: 1,
        program_name: "PPL",
        items: [
          {
            uuid: "u1",
            workout_commit_id: 55,
            workout_modifier_json: {
              modifiers: [
                {
                  target_uuid: "x",
                  target_type: "block",
                  field: "sets",
                  delta: -1,
                },
                {
                  target_uuid: "y",
                  target_type: "exercise",
                  field: "target_rep_range_max",
                  delta: 2,
                },
              ],
            },
            workout_commit: {
              id: 55,
              name: "v1",
              workout_id: 7,
              workout_name: "Day A",
            },
          },
        ],
      },
    ]);
    const { Wrapper } = harness();
    render(<MonthCalendar initialDate={new Date(2026, 3, 15)} />, {
      wrapper: Wrapper,
    });
    await waitFor(() => {
      expect(apApi.getAggregateSchedule).toHaveBeenCalled();
    });
    const day10Cell = screen
      .getAllByRole("gridcell")
      .find((el) => el.textContent?.startsWith("10") && el.getAttribute("data-in-month") === "true");
    fireEvent.click(day10Cell!);
    expect(await screen.findByText(/2 modifiers/i)).toBeInTheDocument();
  });
});
