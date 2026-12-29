import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

vi.mock("@/lib/api/activePrograms", () => ({
  getActivePrograms: vi.fn(),
  getTodayWorkout: vi.fn(),
  getAggregateSchedule: vi.fn(),
  todayLocalDateString: vi.fn(() => "2026-04-05"),
}));

vi.mock("@/lib/context/AuthContext", () => ({
  useAuth: () => ({
    user: { id: 1, username: "alice", email_verified_at: "2026-01-01" },
    loading: false,
    login: vi.fn(),
    logout: vi.fn(),
    register: vi.fn(),
  }),
}));

import DashboardPage from "@/app/(app)/dashboard/page";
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

describe("DashboardPage", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(apApi.getTodayWorkout).mockResolvedValue(
      mockAxiosResponse({
        date: "2026-04-09",
        day_index: 0,
        is_rest_day: false,
        items: [],
      })
    );
  });
  afterEach(() => {
    cleanup();
  });

  it("renders the Dashboard title (Phase 30 dropped the @username greeting)", async () => {
    vi.mocked(apApi.getActivePrograms).mockResolvedValue(
      mockPaginatedResponse<UserActiveProgram>([], { per_page: 100 })
    );
    const { Wrapper } = harness();
    render(<DashboardPage />, { wrapper: Wrapper });
    expect(
      await screen.findByRole("heading", { level: 1, name: /Dashboard/i })
    ).toBeInTheDocument();
    expect(screen.queryByText(/@alice/)).not.toBeInTheDocument();
  });

  it("renders the No active programs empty state with a Manage link", async () => {
    vi.mocked(apApi.getActivePrograms).mockResolvedValue(
      mockPaginatedResponse<UserActiveProgram>([], { per_page: 100 })
    );
    const { Wrapper } = harness();
    render(<DashboardPage />, { wrapper: Wrapper });
    expect(
      await screen.findByRole("heading", { level: 2, name: /No active programs/i })
    ).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: /Manage Programs/i })
    ).toHaveAttribute("href", "/active-programs");
  });

  it("renders one TodayWorkoutCard per active program", async () => {
    vi.mocked(apApi.getActivePrograms).mockResolvedValue(
      mockPaginatedResponse<UserActiveProgram>(
        [
          ap(),
          ap({
            id: 2,
            program_commit: {
              ...ap().program_commit!,
              program_id: 200,
              program_name: "Stronglifts",
            },
          }),
        ],
        { per_page: 100 }
      )
    );
    const { Wrapper } = harness();
    render(<DashboardPage />, { wrapper: Wrapper });
    expect(
      await screen.findByRole("heading", { level: 3, name: /Push Pull Legs/i })
    ).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { level: 3, name: /Stronglifts/i })
    ).toBeInTheDocument();
  });

  it("renders all six quick-action tiles with correct hrefs", async () => {
    vi.mocked(apApi.getActivePrograms).mockResolvedValue(
      mockPaginatedResponse<UserActiveProgram>([], { per_page: 100 })
    );
    const { Wrapper } = harness();
    render(<DashboardPage />, { wrapper: Wrapper });

    // Wait for the page to settle so the heading is in the DOM.
    await screen.findByRole("heading", { level: 2, name: /Quick actions/i });

    const links: Array<[RegExp, string]> = [
      [/Log Workout/i, "/log"],
      [/View Schedule/i, "/schedule"],
      [/My Library/i, "/library"],
      [/Discover/i, "/discover"],
      [/Stats/i, "/stats"],
      [/Active Programs/i, "/active-programs"],
    ];
    for (const [name, href] of links) {
      const link = screen.getByRole("link", { name });
      expect(link).toHaveAttribute("href", href);
    }
  });
});
