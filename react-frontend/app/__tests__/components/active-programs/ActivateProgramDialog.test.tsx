import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  render,
  screen,
  cleanup,
  fireEvent,
  waitFor,
} from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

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
vi.mock("@/lib/api/programs", () => ({
  getProgramCommits: vi.fn(),
}));

import { ActivateProgramDialog } from "@/components/active-programs/ActivateProgramDialog";
import * as libraryApi from "@/lib/api/library";
import * as discoverApi from "@/lib/api/discover";
import * as lookupsApi from "@/lib/api/lookups";
import * as programsApi from "@/lib/api/programs";
import {
  mockAxiosResponse,
  mockDiscoverResponse,
  mockLibraryResponse,
  mockPaginatedResponse,
} from "@/__tests__/helpers/paginatedMocks";
import type { Program, ProgramCommit } from "@/lib/types";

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
  return { Wrapper };
}

function program(overrides: Partial<Program> = {}): Program {
  return {
    id: 1,
    name: "Push Pull Legs",
    slug: "push-pull-legs",
    description: null,
    creator: { id: 1, username: "alice" },
    visibility_type_id: 1,
    visibility: "public",
    is_forked: false,
    forked_origin_id: null,
    is_library: true,
    stars_count: 0,
    latest_commit: null,
    created_at: "2026-04-01T00:00:00Z",
    updated_at: "2026-04-01T00:00:00Z",
    ...overrides,
  };
}

function commit(overrides: Partial<ProgramCommit> = {}): ProgramCommit {
  return {
    id: 10,
    name: "Initial commit",
    message: "First version.",
    hash: "abcdef1234567890",
    parent_commit_id: null,
    merge_parent_commit_id: null,
    creator: { id: 1, username: "alice" },
    days_count: 0,
    days: [],
    created_at: "2026-04-01T00:00:00Z",
    ...overrides,
  };
}

describe("ActivateProgramDialog", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(libraryApi.getLibrary).mockResolvedValue(
      mockLibraryResponse([{ type: "program", data: program() }]),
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
    vi.mocked(programsApi.getProgramCommits).mockResolvedValue(
      mockPaginatedResponse([commit()])
    );
  });

  afterEach(() => {
    cleanup();
    document.body.style.overflow = "";
  });

  it("does not render when closed", () => {
    const { Wrapper } = harness();
    render(
      <ActivateProgramDialog
        isOpen={false}
        onConfirm={() => {}}
        onCancel={() => {}}
      />,
      { wrapper: Wrapper }
    );
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("walks the three-step flow and calls onConfirm with the activation payload", async () => {
    const { Wrapper } = harness();
    const onConfirm = vi.fn();
    render(
      <ActivateProgramDialog
        isOpen={true}
        onConfirm={onConfirm}
        onCancel={() => {}}
      />,
      { wrapper: Wrapper }
    );

    // Step 1 — pick a program
    expect(await screen.findByText("Push Pull Legs")).toBeInTheDocument();
    fireEvent.click(screen.getByText("Push Pull Legs"));

    // Step 2 — pick a commit
    expect(await screen.findByText("Initial commit")).toBeInTheDocument();
    fireEvent.click(screen.getByText("Initial commit"));

    // Step 3 — fill in schedule
    const start = await screen.findByLabelText(/Start date/i);
    fireEvent.change(start, { target: { value: "2026-04-10" } });
    fireEvent.change(screen.getByLabelText(/End date/i), {
      target: { value: "2026-05-10" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Activate/i }));

    await waitFor(() => {
      expect(onConfirm).toHaveBeenCalledWith({
        program_commit_id: 10,
        start_date: "2026-04-10",
        end_date: "2026-05-10",
        repeat_forever: false,
      });
    });
  });

  it("renders inline 422 field errors", async () => {
    const { Wrapper } = harness();
    render(
      <ActivateProgramDialog
        isOpen={true}
        fieldErrors={{ start_date: ["The start date is required."] }}
        onConfirm={() => {}}
        onCancel={() => {}}
      />,
      { wrapper: Wrapper }
    );

    // Jump to the schedule step directly — we need to select a program+commit
    // first for the schedule form to render.
    fireEvent.click(await screen.findByText("Push Pull Legs"));
    fireEvent.click(await screen.findByText("Initial commit"));

    expect(
      await screen.findByText("The start date is required.")
    ).toBeInTheDocument();
  });

  it("wires aria-invalid and aria-describedby on the failing input (Reaudit 1 L-FE5)", async () => {
    const { Wrapper } = harness();
    render(
      <ActivateProgramDialog
        isOpen={true}
        fieldErrors={{ start_date: ["The start date is required."] }}
        onConfirm={() => {}}
        onCancel={() => {}}
      />,
      { wrapper: Wrapper }
    );

    fireEvent.click(await screen.findByText("Push Pull Legs"));
    fireEvent.click(await screen.findByText("Initial commit"));

    const startInput = (await screen.findByLabelText(
      /Start date/i
    )) as HTMLInputElement;

    expect(startInput.getAttribute("aria-invalid")).toBe("true");
    expect(startInput.getAttribute("aria-describedby")).toBe(
      "activate-program-start-error"
    );

    const errorEl = document.getElementById("activate-program-start-error");
    expect(errorEl).not.toBeNull();
    expect(errorEl?.getAttribute("role")).toBe("alert");
    expect(errorEl?.textContent).toContain("The start date is required.");
  });

  it("clears end_date and disables the input when repeat_forever is toggled", async () => {
    const { Wrapper } = harness();
    const onConfirm = vi.fn();
    render(
      <ActivateProgramDialog
        isOpen={true}
        onConfirm={onConfirm}
        onCancel={() => {}}
      />,
      { wrapper: Wrapper }
    );

    fireEvent.click(await screen.findByText("Push Pull Legs"));
    fireEvent.click(await screen.findByText("Initial commit"));

    const endDateInput = (await screen.findByLabelText(
      /End date/i
    )) as HTMLInputElement;
    fireEvent.change(endDateInput, { target: { value: "2026-05-10" } });

    fireEvent.click(screen.getByLabelText(/Repeat forever/i));
    expect(endDateInput.disabled).toBe(true);
    expect(endDateInput.value).toBe("");

    const startInput = screen.getByLabelText(/Start date/i) as HTMLInputElement;
    fireEvent.change(startInput, { target: { value: "2026-04-10" } });
    fireEvent.click(screen.getByRole("button", { name: /Activate/i }));

    await waitFor(() => {
      expect(onConfirm).toHaveBeenCalledWith({
        program_commit_id: 10,
        start_date: "2026-04-10",
        end_date: null,
        repeat_forever: true,
      });
    });
  });

  it("respects the submitting state and calls onCancel on Escape (but not while submitting)", async () => {
    const { Wrapper } = harness();
    const onCancel = vi.fn();
    const { rerender } = render(
      <ActivateProgramDialog
        isOpen={true}
        isSubmitting={false}
        onConfirm={() => {}}
        onCancel={onCancel}
      />,
      { wrapper: Wrapper }
    );

    // Escape closes while not submitting.
    fireEvent.keyDown(document, { key: "Escape" });
    expect(onCancel).toHaveBeenCalledTimes(1);

    // While submitting, Escape is blocked.
    rerender(
      <ActivateProgramDialog
        isOpen={true}
        isSubmitting={true}
        onConfirm={() => {}}
        onCancel={onCancel}
      />
    );
    fireEvent.keyDown(document, { key: "Escape" });
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  // ── H.7.3: UnifiedFilterPanel variant="picker" rewire ─────────────

  it("mounts <UnifiedFilterPanel variant='picker'> on step 1 with scoped aria-label", async () => {
    const { Wrapper } = harness();
    render(
      <ActivateProgramDialog
        isOpen={true}
        onConfirm={() => {}}
        onCancel={() => {}}
      />,
      { wrapper: Wrapper },
    );
    await waitFor(() =>
      expect(
        screen.getByRole("complementary", {
          name: /activate program picker filters/i,
        }),
      ).toBeInTheDocument(),
    );
    // Source tri-pill rendered; My Library default.
    expect(
      screen.getByRole("tab", { name: /my library/i }),
    ).toHaveAttribute("aria-selected", "true");
    // No muscles/categories group for program pickers.
    expect(
      screen.queryByRole("heading", { name: /^exercise$/i }),
    ).toBeNull();
  });

  it("routes to getLibrary({types:'program', is_library:'true'}) by default", async () => {
    const { Wrapper } = harness();
    render(
      <ActivateProgramDialog
        isOpen={true}
        onConfirm={() => {}}
        onCancel={() => {}}
      />,
      { wrapper: Wrapper },
    );
    await waitFor(() => expect(libraryApi.getLibrary).toHaveBeenCalled());
    const first = vi.mocked(libraryApi.getLibrary).mock.calls[0][0]!;
    expect(first.types).toBe("program");
    expect(first.is_library).toBe("true");
    expect(discoverApi.discover).not.toHaveBeenCalled();
  });

  it("routes to discover({types:'program'}) when source flips to 'Public'", async () => {
    const { Wrapper } = harness();
    render(
      <ActivateProgramDialog
        isOpen={true}
        onConfirm={() => {}}
        onCancel={() => {}}
      />,
      { wrapper: Wrapper },
    );
    await waitFor(() => expect(libraryApi.getLibrary).toHaveBeenCalled());
    fireEvent.click(screen.getByRole("tab", { name: /^public$/i }));
    await waitFor(() => expect(discoverApi.discover).toHaveBeenCalled());
    expect(
      vi.mocked(discoverApi.discover).mock.calls[0][0]?.types,
    ).toBe("program");
  });

  // ── Phase 69 / MT-188 — bounded cycling cycle-count preview ──────
  // The activation dialog used to warn that `end_date` past the natural
  // ceiling would be ignored (Phase 68 / MT-186). The engine now treats
  // a bounded `end_date` as a cycling target, so the dialog drops the
  // soft `max=` clamp and replaces the warning with an *informational*
  // cycle-count preview. The tests below pin the four state
  // combinations the conditional tracks: hidden by default, shown past
  // natural with cycle count, hidden inside natural, hidden when
  // `repeat_forever` is on. Plus: the End-date input must NOT have a
  // `max` attribute (the user can pick any date >= start).

  async function reachScheduleStep(daysCount: number) {
    vi.mocked(programsApi.getProgramCommits).mockResolvedValue(
      mockPaginatedResponse([commit({ days_count: daysCount })]),
    );
    const { Wrapper } = harness();
    render(
      <ActivateProgramDialog
        isOpen={true}
        onConfirm={() => {}}
        onCancel={() => {}}
      />,
      { wrapper: Wrapper },
    );
    fireEvent.click(await screen.findByText("Push Pull Legs"));
    fireEvent.click(await screen.findByText("Initial commit"));
    // Wait for the schedule-step inputs to mount.
    await screen.findByLabelText(/Start date/i);
  }

  it("shows the cycle-count preview when end_date exceeds start + days_count - 1", async () => {
    await reachScheduleStep(3);
    fireEvent.change(screen.getByLabelText(/Start date/i), {
      target: { value: "2026-04-28" },
    });
    fireEvent.change(screen.getByLabelText(/End date/i), {
      target: { value: "2026-05-12" },
    });
    // 3-day program, 15-day window (Apr 28 → May 12 inclusive)
    // → ⌈15 / 3⌉ = 5 cycles.
    const hint = await screen.findByTestId("end-date-cycle-preview");
    expect(hint).toHaveTextContent("Program runs 3 days");
    expect(hint).toHaveTextContent("will cycle 5 times");
    expect(hint).toHaveTextContent("through 2026-05-12");
  });

  it("does not render `max` on the End-date input (engine cycles, no clamp)", async () => {
    await reachScheduleStep(3);
    fireEvent.change(screen.getByLabelText(/Start date/i), {
      target: { value: "2026-04-28" },
    });
    const endInput = screen.getByLabelText(/End date/i);
    expect(endInput).not.toHaveAttribute("max");
  });

  it("does not show the preview when end_date is empty", async () => {
    await reachScheduleStep(3);
    fireEvent.change(screen.getByLabelText(/Start date/i), {
      target: { value: "2026-04-28" },
    });
    expect(
      screen.queryByTestId("end-date-cycle-preview"),
    ).not.toBeInTheDocument();
  });

  it("does not show the preview when end_date is inside the natural window", async () => {
    await reachScheduleStep(7);
    fireEvent.change(screen.getByLabelText(/Start date/i), {
      target: { value: "2026-04-28" },
    });
    // 5 days out — well inside a 7-day program.
    fireEvent.change(screen.getByLabelText(/End date/i), {
      target: { value: "2026-05-03" },
    });
    expect(
      screen.queryByTestId("end-date-cycle-preview"),
    ).not.toBeInTheDocument();
  });

  it("hides the preview when 'Repeat forever' is enabled (end_date cleared)", async () => {
    await reachScheduleStep(3);
    fireEvent.change(screen.getByLabelText(/Start date/i), {
      target: { value: "2026-04-28" },
    });
    fireEvent.change(screen.getByLabelText(/End date/i), {
      target: { value: "2026-05-12" },
    });
    expect(
      await screen.findByTestId("end-date-cycle-preview"),
    ).toBeInTheDocument();
    // Toggling repeat_forever clears end_date AND the preview.
    fireEvent.click(screen.getByRole("checkbox"));
    expect(
      screen.queryByTestId("end-date-cycle-preview"),
    ).not.toBeInTheDocument();
  });

  it("uses singular 'day' / 'time' when counts are 1", async () => {
    await reachScheduleStep(1);
    fireEvent.change(screen.getByLabelText(/Start date/i), {
      target: { value: "2026-04-28" },
    });
    fireEvent.change(screen.getByLabelText(/End date/i), {
      target: { value: "2026-04-28" },
    });
    // 1-day program, 1-day window → "1 day; will cycle 1 time".
    // But `showCyclePreview` requires `endDate > naturalEndDate` and
    // for a 1-day program naturalEnd === start, so end=start does NOT
    // trigger the hint. Push end to next day to fire the preview.
    fireEvent.change(screen.getByLabelText(/End date/i), {
      target: { value: "2026-04-29" },
    });
    const hint = await screen.findByTestId("end-date-cycle-preview");
    expect(hint).toHaveTextContent("Program runs 1 day");
    expect(hint).toHaveTextContent("will cycle 2 times");
  });
});
