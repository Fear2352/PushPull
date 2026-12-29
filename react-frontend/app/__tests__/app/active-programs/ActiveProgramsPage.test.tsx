import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  render,
  screen,
  cleanup,
  fireEvent,
  waitFor,
  within,
} from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

vi.mock("@/lib/api/activePrograms", () => ({
  getActivePrograms: vi.fn(),
  createActiveProgram: vi.fn(),
  updateActiveProgram: vi.fn(),
  deleteActiveProgram: vi.fn(),
}));

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));

import ActiveProgramsPage from "@/app/(app)/active-programs/page";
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
    defaultOptions: {
      queries: { retry: false },
      mutations: { retry: false },
    },
  });
  function Wrapper({ children }: { children: React.ReactNode }) {
    return (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    );
  }
  return { client, Wrapper };
}

function paginated(items: UserActiveProgram[]) {
  return mockPaginatedResponse<UserActiveProgram>(items);
}

describe("ActiveProgramsPage", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(apApi.getActivePrograms).mockResolvedValue(paginated([]));
  });
  afterEach(() => {
    cleanup();
    document.body.style.overflow = "";
  });

  it("renders empty state when no active programs exist", async () => {
    const { Wrapper } = harness();
    render(<ActiveProgramsPage />, { wrapper: Wrapper });
    expect(
      await screen.findByRole("heading", { level: 2, name: /No active programs/i })
    ).toBeInTheDocument();
  });

  it("renders a card per active program with the progress indicator", async () => {
    vi.mocked(apApi.getActivePrograms).mockResolvedValue(paginated([ap()]));
    const { Wrapper } = harness();
    render(<ActiveProgramsPage />, { wrapper: Wrapper });
    expect(
      await screen.findByRole("heading", { level: 2, name: /Push Pull Legs/i })
    ).toBeInTheDocument();
    expect(screen.getByText(/Day 3 of 7/i)).toBeInTheDocument();
  });

  it("shows 'Program complete' when is_complete is true", async () => {
    vi.mocked(apApi.getActivePrograms).mockResolvedValue(
      paginated([ap({ is_complete: true, current_day_index: null })])
    );
    const { Wrapper } = harness();
    render(<ActiveProgramsPage />, { wrapper: Wrapper });
    expect(await screen.findByText(/Program complete/i)).toBeInTheDocument();
  });

  it("renders repeating date range when repeat_forever is set", async () => {
    vi.mocked(apApi.getActivePrograms).mockResolvedValue(
      paginated([ap({ repeat_forever: true })])
    );
    const { Wrapper } = harness();
    render(<ActiveProgramsPage />, { wrapper: Wrapper });
    expect(
      await screen.findByText(/2026-04-01 · repeating/i)
    ).toBeInTheDocument();
  });

  it("opens the deactivate confirm dialog and calls the delete mutation", async () => {
    vi.mocked(apApi.getActivePrograms).mockResolvedValue(paginated([ap()]));
    vi.mocked(apApi.deleteActiveProgram).mockResolvedValue(
      mockAxiosResponse(undefined as never)
    );
    const { Wrapper } = harness();
    render(<ActiveProgramsPage />, { wrapper: Wrapper });

    fireEvent.click(await screen.findByRole("button", { name: /Deactivate/i }));
    const dialog = await screen.findByRole("alertdialog", {
      name: /Deactivate program\?/i,
    });

    // The "Deactivate" label appears twice — once on the card and once in the
    // confirm dialog — so scope the query to the dialog.
    fireEvent.click(
      within(dialog).getByRole("button", { name: /^Deactivate$/i })
    );

    await waitFor(() => {
      expect(apApi.deleteActiveProgram).toHaveBeenCalledWith(1);
    });
  });

  it("exposes a 'View Schedule' cross-navigation link", async () => {
    const { Wrapper } = harness();
    render(<ActiveProgramsPage />, { wrapper: Wrapper });
    const link = await screen.findByRole("link", { name: /View Schedule/i });
    expect(link).toHaveAttribute("href", "/schedule");
  });
});
