import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

vi.mock("@/lib/api/exercises", () => ({
  getExercise: vi.fn(),
}));

vi.mock("@/lib/api/stats", () => ({
  getExerciseStats: vi.fn(),
}));

import ExerciseStatsDetailClient from "@/app/(app)/stats/users/[username]/exercises/[slug]/ExerciseStatsDetailClient";
import * as exercisesApi from "@/lib/api/exercises";
import * as statsApi from "@/lib/api/stats";
import type { Exercise } from "@/lib/types";
import type { ExerciseStats } from "@/lib/api/stats";

const EXERCISE: Exercise = {
  id: 42,
  name: "Bench Press",
  slug: "bench-press",
  description: "Flat barbell bench press.",
  visibility_type_id: 1,
  visibility: "public",
  creator: { id: 1, username: "alice" },
  is_forked: false,
  forked_origin_id: null,
  is_library: true,
  is_starred: false,
  stars_count: 5,
  muscles: [
    { muscle_id: 1, muscle_name: "Chest", category_id: 1, category_name: "primary" },
  ],
  created_at: "2026-01-01T00:00:00Z",
  updated_at: "2026-04-01T00:00:00Z",
};

const STATS: ExerciseStats = {
  volume_over_time: [{ date: "2026-04-01", total_volume: 800, total_sets: 4 }],
  estimated_1rm_progression: [{ date: "2026-04-01", estimated_1rm: 120 }],
  personal_records: {
    heaviest_weight: { weight: 100, reps: 5, date: "2026-04-01" },
    most_reps: { weight: 80, reps: 12, date: "2026-03-28" },
    highest_volume_set: { weight: 80, reps: 12, volume: 960, date: "2026-03-28" },
    best_estimated_1rm: { weight: 100, reps: 5, estimated_1rm: 116.67, date: "2026-04-01" },
  },
  recent_sets: [
    { date: "2026-04-01", set_index: 0, reps: 5, weight: 100, rir: 2 },
  ],
};

function harness(username = "alice", slug = "bench-press") {
  const client = new QueryClient({
    defaultOptions: {
      queries: { retry: false },
      mutations: { retry: false },
    },
  });
  return render(
    <QueryClientProvider client={client}>
      <ExerciseStatsDetailClient username={username} slug={slug} />
    </QueryClientProvider>,
  );
}

describe("ExerciseStatsDetailClient", () => {
  beforeEach(() => {
    vi.mocked(exercisesApi.getExercise).mockResolvedValue({
      data: { data: EXERCISE },
    } as never);
    vi.mocked(statsApi.getExerciseStats).mockResolvedValue({
      data: { data: STATS },
    } as never);
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("fetches exercise and stats with the slugged (username, slug) args", async () => {
    harness("alice", "bench-press");
    await screen.findByText("Bench Press");

    expect(exercisesApi.getExercise).toHaveBeenCalledWith("alice", "bench-press");
    expect(statsApi.getExerciseStats).toHaveBeenCalledWith("alice", "bench-press");
  });

  it("renders the exercise name and muscle tags on success", async () => {
    harness();
    expect(await screen.findByText("Bench Press")).toBeInTheDocument();
    expect(screen.getByText("Chest")).toBeInTheDocument();
  });

  it("renders EmptyState when the exercise query returns 404", async () => {
    vi.mocked(exercisesApi.getExercise).mockRejectedValue({
      response: { status: 404 },
    });

    harness();
    expect(await screen.findByText("Exercise not found")).toBeInTheDocument();
  });

  it("renders EmptyState when the stats query returns 404", async () => {
    vi.mocked(statsApi.getExerciseStats).mockRejectedValue({
      response: { status: 404 },
    });

    harness();
    expect(await screen.findByText("Stats unavailable")).toBeInTheDocument();
  });

  it("renders a back link to /stats", async () => {
    harness();
    await screen.findByText("Bench Press");
    const backLinks = screen.getAllByText(/Back to stats/);
    expect(backLinks.length).toBeGreaterThan(0);
    const link = backLinks[0].closest("a");
    expect(link?.getAttribute("href")).toBe("/stats");
  });
});
