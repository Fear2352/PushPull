import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

import { ScheduleTodayColumn } from "@/components/schedule/ScheduleTodayColumn";
import type { UserActiveProgram } from "@/lib/types";

vi.mock("@/lib/api/activePrograms", () => ({
  getTodayWorkout: vi.fn(() => Promise.resolve({ data: { date: "2026-04-05", day_index: 0, is_rest_day: false, items: [] } })),
  todayLocalDateString: vi.fn(() => "2026-04-05"),
}));

function ap(id: number): UserActiveProgram {
  return {
    id,
    user_id: 1,
    program_commit_id: 10 + id,
    start_date: "2026-04-01",
    end_date: null,
    repeat_forever: false,
    current_day_index: 0,
    total_days: 3,
    is_complete: false,
    program_commit: {
      id: 10 + id,
      name: "Initial commit",
      hash: "abcdef1234567890",
      program_id: 100 + id,
      program_name: `Program ${id}`,
    },
    created_at: "2026-04-01T00:00:00Z",
    updated_at: "2026-04-01T00:00:00Z",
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

function mockMatchMedia(matches: boolean) {
  const listeners: Array<(e: MediaQueryListEvent) => void> = [];
  const mql = {
    matches,
    media: "",
    onchange: null,
    addEventListener: (_: string, fn: (e: MediaQueryListEvent) => void) => {
      listeners.push(fn);
    },
    removeEventListener: (_: string, fn: (e: MediaQueryListEvent) => void) => {
      const idx = listeners.indexOf(fn);
      if (idx !== -1) listeners.splice(idx, 1);
    },
    addListener: () => {},
    removeListener: () => {},
    dispatchEvent: () => false,
  };
  window.matchMedia = vi.fn().mockReturnValue(mql);
  return mql;
}

describe("ScheduleTodayColumn", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });
  afterEach(() => {
    cleanup();
  });

  it("renders nothing inside a disclosure when loading", () => {
    mockMatchMedia(false);
    const { Wrapper } = harness();
    render(
      <ScheduleTodayColumn
        isLoading
        isError={false}
        activePrograms={[]}
      />,
      { wrapper: Wrapper },
    );
    expect(screen.getByRole("status")).toHaveTextContent(/Loading/i);
    expect(document.querySelector(".schedule-today-dropdown")).toBeNull();
  });

  it("renders the EmptyState (no disclosure) when there are no active programs", () => {
    mockMatchMedia(false);
    const { Wrapper } = harness();
    render(
      <ScheduleTodayColumn
        isLoading={false}
        isError={false}
        activePrograms={[]}
      />,
      { wrapper: Wrapper },
    );
    expect(screen.getByText(/No active programs/i)).toBeInTheDocument();
    expect(document.querySelector(".schedule-today-dropdown")).toBeNull();
  });

  it("renders a collapsed disclosure on narrow viewports (matchMedia false)", () => {
    mockMatchMedia(false);
    const { Wrapper } = harness();
    render(
      <ScheduleTodayColumn
        isLoading={false}
        isError={false}
        activePrograms={[ap(1), ap(2)]}
      />,
      { wrapper: Wrapper },
    );
    const details = document.querySelector(
      ".schedule-today-dropdown",
    ) as HTMLDetailsElement | null;
    expect(details).not.toBeNull();
    expect(details!.open).toBe(false);
    expect(screen.getByText(/Today's workouts \(2\)/)).toBeInTheDocument();
  });

  it("renders an open disclosure on desktop (matchMedia true)", () => {
    mockMatchMedia(true);
    const { Wrapper } = harness();
    render(
      <ScheduleTodayColumn
        isLoading={false}
        isError={false}
        activePrograms={[ap(1)]}
      />,
      { wrapper: Wrapper },
    );
    const details = document.querySelector(
      ".schedule-today-dropdown",
    ) as HTMLDetailsElement | null;
    expect(details).not.toBeNull();
    expect(details!.open).toBe(true);
  });

  it("toggling the summary flips the open state", () => {
    mockMatchMedia(false);
    const { Wrapper } = harness();
    render(
      <ScheduleTodayColumn
        isLoading={false}
        isError={false}
        activePrograms={[ap(1)]}
      />,
      { wrapper: Wrapper },
    );
    const details = document.querySelector(
      ".schedule-today-dropdown",
    ) as HTMLDetailsElement;
    expect(details.open).toBe(false);
    details.open = true;
    details.dispatchEvent(new Event("toggle"));
    expect(details.open).toBe(true);
  });
});
