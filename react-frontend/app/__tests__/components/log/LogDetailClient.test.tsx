import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

const pushMock = vi.fn();
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: pushMock, back: vi.fn(), replace: vi.fn() }),
}));

vi.mock("@/lib/api/logs", () => ({
  getWorkoutLog: vi.fn(),
  deleteWorkoutLog: vi.fn(),
}));

vi.mock("@/lib/api/exports", () => ({
  downloadLogExport: vi.fn(),
}));

vi.mock("sonner", () => ({
  toast: {
    success: vi.fn(),
    error: vi.fn(),
    loading: vi.fn(),
    dismiss: vi.fn(),
  },
}));

import LogDetailClient, {
  groupByExercise,
  toLocalIsoDate,
} from "@/app/(app)/log/[logId]/LogDetailClient";
import * as logsApi from "@/lib/api/logs";
import * as exportsApi from "@/lib/api/exports";
import { mockAxiosResponse } from "@/__tests__/helpers/paginatedMocks";
import { toast } from "sonner";
import type { WorkoutExerciseLog, WorkoutLog } from "@/lib/types";

function makeExerciseLog(
  overrides: Partial<WorkoutExerciseLog> = {},
): WorkoutExerciseLog {
  return {
    id: 1,
    workout_log_id: 1,
    workout_block_exercise_uuid: null,
    exercise_id: 1,
    order_index: 0,
    set_index: 0,
    reps: 10,
    weight: 80,
    rir: null,
    exercise: {
      id: 1,
      name: "Bench Press",
    },
    created_at: "",
    updated_at: "",
    ...overrides,
  };
}

describe("groupByExercise", () => {
  it("groups sets for the same (order_index, exercise_id)", () => {
    const logs = [
      makeExerciseLog({ id: 1, set_index: 1, reps: 8, weight: 85 }),
      makeExerciseLog({ id: 2, set_index: 0, reps: 10, weight: 80 }),
      makeExerciseLog({ id: 3, set_index: 2, reps: 6, weight: 90 }),
    ];
    const grouped = groupByExercise(logs);
    expect(grouped).toHaveLength(1);
    expect(grouped[0].sets.map((s) => s.set_index)).toEqual([0, 1, 2]);
    expect(grouped[0].exerciseName).toBe("Bench Press");
  });

  it("creates separate groups for different order_index values", () => {
    const logs = [
      makeExerciseLog({ id: 1, order_index: 0, exercise_id: 1 }),
      makeExerciseLog({
        id: 2,
        order_index: 1,
        exercise_id: 2,
        exercise: { id: 2, name: "Squat" },
      }),
    ];
    const grouped = groupByExercise(logs);
    expect(grouped).toHaveLength(2);
    expect(grouped[0].orderIndex).toBe(0);
    expect(grouped[1].orderIndex).toBe(1);
  });

  it("sorts groups by order_index", () => {
    const logs = [
      makeExerciseLog({
        id: 1,
        order_index: 2,
        exercise_id: 3,
        exercise: { id: 3, name: "C" },
      }),
      makeExerciseLog({
        id: 2,
        order_index: 0,
        exercise_id: 1,
        exercise: { id: 1, name: "A" },
      }),
      makeExerciseLog({
        id: 3,
        order_index: 1,
        exercise_id: 2,
        exercise: { id: 2, name: "B" },
      }),
    ];
    const grouped = groupByExercise(logs);
    expect(grouped.map((g) => g.exerciseName)).toEqual(["A", "B", "C"]);
  });

  it("falls back to 'Unknown exercise' when the embed is missing", () => {
    const logs = [makeExerciseLog({ exercise: null })];
    const grouped = groupByExercise(logs);
    expect(grouped[0].exerciseName).toBe("Unknown exercise");
  });

  it("handles empty input", () => {
    expect(groupByExercise([])).toEqual([]);
  });
});

function makeLog(overrides: Partial<WorkoutLog> = {}): WorkoutLog {
  return {
    id: 42,
    user_log_index: 1,
    user_id: 1,
    workout_commit_id: 7,
    user_active_program_id: null,
    performed_at: "2026-04-08T12:00:00Z",
    notes: "Felt strong",
    rpe: 8,
    workout_commit: {
      id: 7,
      name: "Initial commit",
      workout_id: 3,
      workout_name: "Push Day",
    },
    exercise_logs: [
      makeExerciseLog({
        id: 1,
        order_index: 0,
        set_index: 0,
        reps: 10,
        weight: 80,
      }),
      makeExerciseLog({
        id: 2,
        order_index: 0,
        set_index: 1,
        reps: 8,
        weight: 85,
      }),
    ],
    created_at: "",
    updated_at: "",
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
  return Wrapper;
}

describe("LogDetailClient", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(logsApi.getWorkoutLog).mockResolvedValue(
      mockAxiosResponse({ data: makeLog() })
    );
  });

  afterEach(() => {
    cleanup();
  });

  it("renders the session view with metadata and sets", async () => {
    render(<LogDetailClient logIndex={42} />, { wrapper: harness() });
    await screen.findByText("Push Day");
    expect(screen.getByText(/Initial commit/)).toBeInTheDocument();
    expect(screen.getByText(/RPE/)).toBeInTheDocument();
    expect(screen.getByText("8 / 10")).toBeInTheDocument();
    expect(screen.getByText("Felt strong")).toBeInTheDocument();
    expect(screen.getByText("Bench Press")).toBeInTheDocument();
  });

  it("does not render the placeholder Stats tab (Phase 56 / MT-148)", async () => {
    // Pre-Phase-56 the page mounted a per-log Stats tab whose body
    // showed a placeholder copy referencing "Phase 18" — an internal
    // phase reference that shouldn't be user-visible. Phase 56 dropped
    // both the tab and its content. The "View your stats" header
    // button (separate, links to the global /stats surface) is still
    // present.
    render(<LogDetailClient logIndex={42} />, { wrapper: harness() });
    await screen.findByText("Push Day");
    expect(screen.queryByRole("tab", { name: /stats/i })).toBeNull();
    expect(
      screen.queryByText(/Full muscle heatmap lands in Phase 18/i),
    ).toBeNull();
  });

  it("shows 404 empty state when the log is not found", async () => {
    const err = new Error("Request failed") as Error & {
      isAxiosError: boolean;
      response: { status: number };
    };
    err.isAxiosError = true;
    err.response = { status: 404 };
    vi.mocked(logsApi.getWorkoutLog).mockRejectedValue(err);
    render(<LogDetailClient logIndex={42} />, { wrapper: harness() });
    await screen.findByText(/Log not found/i);
    expect(
      screen.getByText(/doesn't exist or isn't visible/i),
    ).toBeInTheDocument();
  });

  it("renders the View your stats cross-navigation link", async () => {
    render(<LogDetailClient logIndex={42} />, { wrapper: harness() });
    await screen.findByText("Push Day");
    const statsLink = screen.getByRole("link", { name: /View your stats/i });
    expect(statsLink).toHaveAttribute("href", "/stats");
  });

  it("calls downloadLogExport with the local-day range derived from performed_at", async () => {
    vi.mocked(exportsApi.downloadLogExport).mockResolvedValue(undefined);
    render(<LogDetailClient logIndex={42} />, { wrapper: harness() });
    await screen.findByText("Push Day");
    const exportButton = screen.getByRole("button", { name: /^Export$/i });
    exportButton.click();
    // The mock is async — wait until the toast.success fires.
    await vi.waitFor(() => {
      expect(exportsApi.downloadLogExport).toHaveBeenCalledTimes(1);
    });
    const expected = toLocalIsoDate("2026-04-08T12:00:00Z");
    expect(exportsApi.downloadLogExport).toHaveBeenCalledWith({
      from: expected,
      to: expected,
    });
    expect(toast.success).toHaveBeenCalledWith("Export downloaded");
  });

  it("toasts on export failure", async () => {
    vi.mocked(exportsApi.downloadLogExport).mockRejectedValue(
      new Error("network down"),
    );
    render(<LogDetailClient logIndex={42} />, { wrapper: harness() });
    await screen.findByText("Push Day");
    screen.getByRole("button", { name: /^Export$/i }).click();
    await vi.waitFor(() => {
      expect(toast.error).toHaveBeenCalledWith("network down");
    });
  });

  it("does not refetch the deleted log after delete success (MT-151)", async () => {
    vi.mocked(logsApi.deleteWorkoutLog).mockResolvedValue(
      mockAxiosResponse(undefined as never),
    );
    render(<LogDetailClient logIndex={42} />, { wrapper: harness() });
    await screen.findByText("Push Day");
    // Initial load fetches the log once.
    expect(logsApi.getWorkoutLog).toHaveBeenCalledTimes(1);

    // Open the delete confirm dialog and confirm.
    screen.getByRole("button", { name: /^Delete$/i }).click();
    const confirmBtn = await screen.findByRole("button", {
      name: /^(Delete|Deleting)/i,
    });
    // Click the confirm dialog's button (the second "Delete" button)
    const confirmButtons = screen
      .getAllByRole("button", { name: /^Delete$/i });
    confirmButtons[confirmButtons.length - 1].click();

    await vi.waitFor(() => {
      expect(logsApi.deleteWorkoutLog).toHaveBeenCalledWith(42);
    });
    await vi.waitFor(() => {
      expect(pushMock).toHaveBeenCalledWith("/log");
    });

    // After delete success the active observer must NOT trigger a stale
    // refetch — that would 404 against the just-deleted resource (MT-151).
    // Give React + Query a microtask + a short flush window to confirm.
    await new Promise((r) => setTimeout(r, 20));
    expect(logsApi.getWorkoutLog).toHaveBeenCalledTimes(1);
    expect(toast.success).toHaveBeenCalledWith("Workout log deleted");
    void confirmBtn;
  });
});

describe("toLocalIsoDate", () => {
  it("returns the local-day Y-m-d for a valid ISO timestamp", () => {
    const result = toLocalIsoDate("2026-04-08T12:00:00Z");
    expect(result).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    // Local day depends on the test runner's tz; assert structure only.
    expect(result.length).toBe(10);
  });

  it("falls back to the first 10 chars when ISO is malformed", () => {
    expect(toLocalIsoDate("not-an-iso")).toBe("not-an-iso");
    expect(toLocalIsoDate("2026-04-08-junk")).toBe("2026-04-08");
  });
});
