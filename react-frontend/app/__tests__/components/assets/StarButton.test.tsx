import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, cleanup, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

vi.mock("@/lib/api/exercises", () => ({
  starExercise: vi.fn(),
  unstarExercise: vi.fn(),
}));
vi.mock("@/lib/api/bundles", () => ({
  starBundle: vi.fn(),
  unstarBundle: vi.fn(),
}));
vi.mock("@/lib/api/workouts", () => ({
  starWorkout: vi.fn(),
  unstarWorkout: vi.fn(),
}));
vi.mock("@/lib/api/programs", () => ({
  starProgram: vi.fn(),
  unstarProgram: vi.fn(),
}));

import { StarButton } from "@/components/assets/StarButton";
import * as exercisesApi from "@/lib/api/exercises";

function harness(client: QueryClient) {
  function Wrapper({ children }: { children: React.ReactNode }) {
    return (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    );
  }
  return Wrapper;
}

describe("StarButton", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    cleanup();
  });

  it("renders the star count and aria-pressed reflects isStarred", () => {
    const client = new QueryClient({
      defaultOptions: { mutations: { retry: false } },
    });
    render(
      <StarButton
        assetType="exercise"
        ownerUsername="testuser"
        assetSlug="test-exercise"
        isStarred={false}
        starsCount={5}
      />,
      { wrapper: harness(client) }
    );
    const btn = screen.getByRole("button");
    expect(btn).toHaveAttribute("aria-pressed", "false");
    expect(screen.getByText("5")).toBeInTheDocument();
  });

  it("optimistically increments the cached count on click", async () => {
    const queryKey = ["exercise", "testuser", "test-exercise"] as const;
    const client = new QueryClient({
      defaultOptions: { mutations: { retry: false } },
    });
    client.setQueryData(queryKey, {
      data: { is_starred: false, stars_count: 5 },
    });
    vi.mocked(exercisesApi.starExercise).mockResolvedValue(
      undefined as never
    );

    render(
      <StarButton
        assetType="exercise"
        ownerUsername="testuser"
        assetSlug="test-exercise"
        isStarred={false}
        starsCount={5}
        queryKey={queryKey}
      />,
      { wrapper: harness(client) }
    );

    screen.getByRole("button").click();

    await waitFor(() => {
      const cached = client.getQueryData<{
        data: { stars_count: number; is_starred: boolean };
      }>(queryKey);
      expect(cached?.data.stars_count).toBe(6);
      expect(cached?.data.is_starred).toBe(true);
    });
    expect(exercisesApi.starExercise).toHaveBeenCalledWith("testuser", "test-exercise");
  });

  it("rolls back the cache when the API call fails", async () => {
    const queryKey = ["exercise", "testuser", "test-exercise"] as const;
    const client = new QueryClient({
      defaultOptions: { mutations: { retry: false } },
    });
    client.setQueryData(queryKey, {
      data: { is_starred: false, stars_count: 5 },
    });
    vi.mocked(exercisesApi.starExercise).mockRejectedValue(new Error("boom"));

    render(
      <StarButton
        assetType="exercise"
        ownerUsername="testuser"
        assetSlug="test-exercise"
        isStarred={false}
        starsCount={5}
        queryKey={queryKey}
      />,
      { wrapper: harness(client) }
    );

    screen.getByRole("button").click();

    await waitFor(() => {
      // The optimistic update gets rolled back to the snapshot.
      const cached = client.getQueryData<{
        data: { stars_count: number; is_starred: boolean };
      }>(queryKey);
      expect(cached?.data.stars_count).toBe(5);
      expect(cached?.data.is_starred).toBe(false);
    });
  });
});
