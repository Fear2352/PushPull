import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  render,
  screen,
  cleanup,
  fireEvent,
  waitFor,
} from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

/**
 * MT-73 regression: the workout detail page exposes a "Start log" button
 * that routes the user straight into the log editor seeded with the
 * workout commit's block tree. The button short-circuits the four-click
 * LogWorkoutDialog library flow and removes the old "fork first" gate.
 *
 * We don't POST on click (deviation from the original Phase 22 plan —
 * see frontend audit entry). Instead we navigate to /log/new with the
 * workout commit params, which reuses NewLogClient's battle-tested
 * createLogSession flow. Read-only /log/:id is not an edit surface, so
 * POSTing an empty log would strand the user.
 */

const pushMock = vi.fn();
const replaceMock = vi.fn();
const searchParamsGetMock = vi.fn().mockReturnValue(null);

vi.mock("next/navigation", () => ({
  useRouter: () => ({
    push: pushMock,
    replace: replaceMock,
    back: vi.fn(),
  }),
  useSearchParams: () => ({
    get: searchParamsGetMock,
    toString: () => "",
  }),
}));

vi.mock("@/lib/api/workouts", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/api/workouts")>();
  return {
    ...actual,
    getWorkout: vi.fn(),
    getWorkoutCommit: vi.fn(),
    getWorkoutCommits: vi.fn(),
    forkWorkout: vi.fn(),
    deleteWorkout: vi.fn(),
  };
});

vi.mock("@/lib/api/exports", () => ({
  downloadWorkoutExport: vi.fn(),
}));

const authMock = vi.fn();
vi.mock("@/lib/context/AuthContext", () => ({
  useAuth: () => authMock(),
}));

vi.mock("@/components/workouts/WorkoutGraphTab", () => ({
  WorkoutGraphTab: () => <div data-testid="workout-graph-tab" />,
}));

vi.mock("@/components/workouts/WorkoutCommitContent", () => ({
  WorkoutCommitContent: () => <div data-testid="workout-commit-content" />,
}));

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));

import WorkoutDetailClient from "@/app/(app)/users/[username]/workouts/[slug]/WorkoutDetailClient";
import * as workoutsApi from "@/lib/api/workouts";

function ax<T>(data: T) {
  return {
    data,
    status: 200,
    statusText: "OK",
    headers: {},
    config: {} as never,
  };
}

const WORKOUT = {
  id: 42,
  name: "Push Day",
  slug: "push-day",
  description: null,
  creator: { id: 7, username: "alice" },
  visibility_type_id: 1,
  visibility: "public",
  is_library: true,
  is_forked: false,
  forked_origin_id: null,
  forked_origin: null,
  stars_count: 3,
  is_starred: false,
  latest_commit: {
    id: 123,
    hash: "b".repeat(64),
    name: "Initial commit",
    message: null,
    workout_id: 42,
    parent_commit_id: null,
    created_at: "2026-04-01T00:00:00Z",
    updated_at: "2026-04-01T00:00:00Z",
  },
  created_at: "2026-01-01T00:00:00Z",
  updated_at: "2026-04-01T00:00:00Z",
};

function harness() {
  const client = new QueryClient({
    defaultOptions: {
      queries: { retry: false },
      mutations: { retry: false },
    },
  });
  return render(
    <QueryClientProvider client={client}>
      <WorkoutDetailClient username="alice" slug="push-day" />
    </QueryClientProvider>
  );
}

describe("WorkoutDetailClient — MT-73 Start log button", () => {
  beforeEach(() => {
    pushMock.mockClear();
    replaceMock.mockClear();
    searchParamsGetMock.mockReset();
    searchParamsGetMock.mockReturnValue(null);
    authMock.mockReturnValue({
      user: { id: 7, username: "alice", email_verified_at: "2026-01-01" },
      loading: false,
    });
    vi.mocked(workoutsApi.getWorkout).mockResolvedValue(
      ax({ data: WORKOUT }) as never
    );
    vi.mocked(workoutsApi.getWorkoutCommits).mockResolvedValue(
      ax({ data: [WORKOUT.latest_commit] }) as never
    );
  });

  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it("renders the Start log button on the workout detail page", async () => {
    harness();
    const btn = await screen.findByTestId("workout-start-log");
    expect(btn).toBeInTheDocument();
    expect(btn).toHaveTextContent(/start log/i);
    expect(btn.tagName).toBe("BUTTON");
    expect(btn.className).toContain("btn-primary");
  });

  it("routes to /log/new with workout + commit query params on click", async () => {
    harness();
    const btn = await screen.findByTestId("workout-start-log");
    fireEvent.click(btn);
    await waitFor(() => expect(pushMock).toHaveBeenCalledTimes(1));
    const target = pushMock.mock.calls[0][0] as string;
    expect(target).toMatch(/^\/log\/new\?/);
    const params = new URLSearchParams(target.split("?")[1]);
    expect(params.get("workout_id")).toBe("42");
    expect(params.get("workout_commit_id")).toBe("123");
    expect(params.get("owner")).toBe("alice");
    expect(params.get("slug")).toBe("push-day");
  });

  it("is visible even when the viewer is not the workout owner", async () => {
    authMock.mockReturnValue({
      user: { id: 99, username: "bob", email_verified_at: "2026-01-01" },
      loading: false,
    });
    harness();
    const btn = await screen.findByTestId("workout-start-log");
    expect(btn).toBeInTheDocument();
    fireEvent.click(btn);
    await waitFor(() => expect(pushMock).toHaveBeenCalledTimes(1));
    expect(pushMock.mock.calls[0][0]).toMatch(/^\/log\/new\?/);
  });
});
