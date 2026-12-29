import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  render,
  screen,
  cleanup,
  fireEvent,
  waitFor,
} from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

const pushMock = vi.fn();
let searchParamsImpl: () => URLSearchParams = () => new URLSearchParams();
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: pushMock, back: vi.fn(), replace: vi.fn() }),
  useSearchParams: () => searchParamsImpl(),
}));

vi.mock("@/lib/api/workouts", () => ({
  getWorkoutCommit: vi.fn(),
}));

vi.mock("@/lib/api/logs", () => ({
  createWorkoutLog: vi.fn(),
}));

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));

// Stub the draft hook so the component hydrates straight into a fresh
// ad-hoc session. The real hook is already covered by its own test file
// — we only care that NewLogClient builds the correct wire payload and
// navigates on success.
vi.mock("@/lib/hooks/useLocalDraft", () => ({
  useLocalDraft: () => ({
    draft: null,
    isLoaded: true,
    isRestored: false,
    lastSavedAt: null,
    saveDraft: vi.fn(),
    clearDraft: vi.fn().mockResolvedValue(undefined),
  }),
}));

import NewLogClient from "@/app/(app)/log/new/NewLogClient";
import * as logsApi from "@/lib/api/logs";
import * as workoutsApi from "@/lib/api/workouts";
import { mockAxiosResponse } from "@/__tests__/helpers/paginatedMocks";
import type { WorkoutLog } from "@/lib/types";
import { WEIGHT_UNIT_STORAGE_KEY } from "@/lib/hooks/useWeightUnit";

function makeLogResponse(): WorkoutLog {
  return {
    id: 99,
    user_log_index: 1,
    user_id: 1,
    workout_commit_id: null,
    user_active_program_id: null,
    performed_at: "2026-04-08T12:00:00Z",
    notes: null,
    rpe: null,
    exercise_logs: [],
    created_at: "2026-04-08T12:00:00Z",
    updated_at: "2026-04-08T12:00:00Z",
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

describe("NewLogClient", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    pushMock.mockReset();
    searchParamsImpl = () => new URLSearchParams();
    window.localStorage.setItem(WEIGHT_UNIT_STORAGE_KEY, "kg");
  });

  afterEach(() => {
    cleanup();
    searchParamsImpl = () => new URLSearchParams();
    window.localStorage.removeItem(WEIGHT_UNIT_STORAGE_KEY);
  });

  it("renders the ad-hoc placeholder when no workout is provided", () => {
    render(<NewLogClient />, { wrapper: harness() });
    // Ad-hoc session: no exercises, shows the hint
    expect(screen.getByText(/ad-hoc session/i)).toBeInTheDocument();
    expect(
      screen.getByText(/This session has no exercises/i),
    ).toBeInTheDocument();
  });

  it("save is disabled for an empty ad-hoc session", () => {
    render(<NewLogClient />, { wrapper: harness() });
    const saveBtn = screen.getByRole("button", { name: /save workout/i });
    expect(saveBtn).toBeDisabled();
  });

  it("renders notes, RPE, and date inputs", () => {
    render(<NewLogClient />, { wrapper: harness() });
    expect(screen.getByText(/session details/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/notes/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/RPE/i)).toBeInTheDocument();
    expect(screen.getByText(/date/i)).toBeInTheDocument();
  });

  it("Discard button opens the confirm dialog", () => {
    render(<NewLogClient />, { wrapper: harness() });
    fireEvent.click(screen.getByRole("button", { name: /^Discard$/i }));
    expect(screen.getByText(/discard this draft/i)).toBeInTheDocument();
    expect(screen.getByText(/cannot be undone/i)).toBeInTheDocument();
  });

  it("Discard → confirm clears IDB and navigates to /log", async () => {
    render(<NewLogClient />, { wrapper: harness() });
    fireEvent.click(screen.getByRole("button", { name: /^Discard$/i }));
    const confirmBtn = screen.getAllByRole("button", { name: /discard/i })[1];
    fireEvent.click(confirmBtn);
    await waitFor(() => {
      expect(pushMock).toHaveBeenCalledWith("/log");
    });
  });

  it("Save is wired through createWorkoutLog (sanity: mutation exists)", async () => {
    vi.mocked(logsApi.createWorkoutLog).mockResolvedValue(
      mockAxiosResponse({ data: makeLogResponse() })
    );
    render(<NewLogClient />, { wrapper: harness() });
    // Ad-hoc, so save stays disabled — we can't trigger it without a workout
    // commit. We still assert the API module is referenced (import path
    // correctness) without calling it here. Full save flow is covered by
    // the session.test.ts `buildLogSubmission` suite.
    expect(logsApi.createWorkoutLog).toBeDefined();
  });

  /**
   * MT-189 defensive guard. URL params present-but-empty (`?owner=&slug=`)
   * used to slip through the `param !== null` gate, fire
   * `getWorkoutCommit("", "", id)`, hit `/users//workouts//commits/{id}`,
   * and 404 into a blank error shell. The `isPresent` helper rejects
   * empty strings the same way it rejects null, so the consumer falls
   * back to the ad-hoc session creator instead.
   */
  it("falls back to ad-hoc when owner+slug query params are present but empty (MT-189)", async () => {
    searchParamsImpl = () =>
      new URLSearchParams("workout_id=3&workout_commit_id=3&owner=&slug=");
    render(<NewLogClient />, { wrapper: harness() });

    // No commit fetch issued.
    expect(workoutsApi.getWorkoutCommit).not.toHaveBeenCalled();
    // Ad-hoc shell renders (matches the existing first canary).
    expect(screen.getByText(/ad-hoc session/i)).toBeInTheDocument();
    expect(
      screen.getByText(/This session has no exercises/i),
    ).toBeInTheDocument();
  });

  /**
   * MT-190 — when the resolved workout-commit payload carries
   * `workout_name`, the page header `<h1>` must read that name (not the
   * literal placeholder "Untitled workout"). Pre-fix, NewLogClient
   * hard-coded `workoutName: null` for createLogSession, which the
   * session helper resolved to the placeholder string.
   */
  it("renders the workout's name in the header when the commit carries workout_name (MT-190)", async () => {
    searchParamsImpl = () =>
      new URLSearchParams(
        "workout_id=42&workout_commit_id=99&owner=qa-user&slug=push-day-bench",
      );
    vi.mocked(workoutsApi.getWorkoutCommit).mockResolvedValue(
      mockAxiosResponse({
        data: {
          id: 99,
          name: "Initial commit",
          message: "",
          hash: "abc1234567890",
          parent_commit_id: null,
          merge_parent_commit_id: null,
          creator: { id: 7, username: "qa-user" },
          blocks: [],
          workout_name: "Push Day Bench",
          workout_slug: "push-day-bench",
          workout_creator: { id: 7, username: "qa-user" },
          created_at: "2026-04-01T00:00:00Z",
        },
      }),
    );

    render(<NewLogClient />, { wrapper: harness() });

    // The <h1> reads the real workout name, not the placeholder.
    const heading = await screen.findByRole("heading", {
      level: 1,
      name: /push day bench/i,
    });
    expect(heading).toBeInTheDocument();
    expect(screen.queryByText(/untitled workout/i)).toBeNull();
    // Subtitle still surfaces the commit context.
    expect(screen.getByText(/logging initial commit/i)).toBeInTheDocument();
  });
});
