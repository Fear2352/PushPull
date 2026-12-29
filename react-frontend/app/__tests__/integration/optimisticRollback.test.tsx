import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { useEffect } from "react";
import { render, cleanup, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

/**
 * Phase 23 integration tests for optimistic update rollback.
 *
 * Star and follow mutations use `onMutate` to optimistically update the cache,
 * then `onError` to roll back on failure. These tests verify the rollback
 * path for each.
 */

// ── Star rollback ────────────────────────────────────────────────────────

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
import * as bundlesApi from "@/lib/api/bundles";

function harness(client: QueryClient) {
  function Wrapper({ children }: { children: React.ReactNode }) {
    return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  }
  return Wrapper;
}

describe("optimistic rollback — StarButton", () => {
  beforeEach(() => vi.clearAllMocks());
  afterEach(() => cleanup());

  it("rolls back exercise star count on API failure", async () => {
    const queryKey = ["exercise", "testuser", "test-ex"] as const;
    const client = new QueryClient({
      defaultOptions: { mutations: { retry: false } },
    });
    client.setQueryData(queryKey, {
      data: { is_starred: false, stars_count: 10 },
    });
    vi.mocked(exercisesApi.starExercise).mockRejectedValue(
      new Error("network")
    );

    render(
      <StarButton
        assetType="exercise"
        ownerUsername="testuser"
        assetSlug="test-ex"
        isStarred={false}
        starsCount={10}
        queryKey={queryKey}
      />,
      { wrapper: harness(client) }
    );

    // Click star.
    document.querySelector("button")!.click();

    await waitFor(() => {
      const cached = client.getQueryData<{
        data: { stars_count: number; is_starred: boolean };
      }>(queryKey);
      // Rolled back to original state.
      expect(cached?.data.stars_count).toBe(10);
      expect(cached?.data.is_starred).toBe(false);
    });
  });

  it("rolls back bundle unstar on API failure", async () => {
    const queryKey = ["bundle", "alice", "my-bundle"] as const;
    const client = new QueryClient({
      defaultOptions: { mutations: { retry: false } },
    });
    client.setQueryData(queryKey, {
      data: { is_starred: true, stars_count: 3 },
    });
    vi.mocked(bundlesApi.unstarBundle).mockRejectedValue(
      new Error("timeout")
    );

    render(
      <StarButton
        assetType="bundle"
        ownerUsername="alice"
        assetSlug="my-bundle"
        isStarred={true}
        starsCount={3}
        queryKey={queryKey}
      />,
      { wrapper: harness(client) }
    );

    document.querySelector("button")!.click();

    await waitFor(() => {
      const cached = client.getQueryData<{
        data: { stars_count: number; is_starred: boolean };
      }>(queryKey);
      expect(cached?.data.stars_count).toBe(3);
      expect(cached?.data.is_starred).toBe(true);
    });
  });
});

// ── Follow rollback ──────────────────────────────────────────────────────

vi.mock("@/lib/api/users", () => ({
  follow: vi.fn(),
  unfollow: vi.fn(),
  searchUsers: vi.fn(),
}));

import { useFollowMutation } from "@/lib/hooks/useFollowMutation";
import * as usersApi from "@/lib/api/users";

function FollowProbe({
  username,
  currentlyFollowing,
}: {
  username: string;
  currentlyFollowing: boolean;
}) {
  const f = useFollowMutation(username);
  useEffect(() => {
    f.toggle(currentlyFollowing);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return null;
}

const PROFILE_KEY = ["user", "profile", "bob"] as const;

function seedProfile(
  client: QueryClient,
  follower_count: number,
  is_following: boolean
) {
  client.setQueryData(PROFILE_KEY, {
    data: {
      id: 5,
      username: "bob",
      bio: null,
      created_at: "2026-01-01T00:00:00.000Z",
      exercise_count: 0,
      exercise_bundle_count: 0,
      workout_count: 0,
      program_count: 0,
      follower_count,
      following_count: 0,
      is_following,
    },
  });
}

describe("optimistic rollback — follow/unfollow", () => {
  beforeEach(() => vi.clearAllMocks());
  afterEach(() => cleanup());

  it("rolls back follower count on follow failure", async () => {
    const client = new QueryClient({
      defaultOptions: { mutations: { retry: false } },
    });
    seedProfile(client, 5, false);
    vi.mocked(usersApi.follow).mockRejectedValue(new Error("server error"));

    render(<FollowProbe username="bob" currentlyFollowing={false} />, {
      wrapper: harness(client),
    });

    await waitFor(() => {
      const cached = client.getQueryData<{
        data: { follower_count: number; is_following: boolean };
      }>(PROFILE_KEY);
      expect(cached?.data.follower_count).toBe(5);
      expect(cached?.data.is_following).toBe(false);
    });
  });

  it("rolls back follower count on unfollow failure", async () => {
    const client = new QueryClient({
      defaultOptions: { mutations: { retry: false } },
    });
    seedProfile(client, 5, true);
    vi.mocked(usersApi.unfollow).mockRejectedValue(new Error("server error"));

    render(<FollowProbe username="bob" currentlyFollowing={true} />, {
      wrapper: harness(client),
    });

    await waitFor(() => {
      const cached = client.getQueryData<{
        data: { follower_count: number; is_following: boolean };
      }>(PROFILE_KEY);
      expect(cached?.data.follower_count).toBe(5);
      expect(cached?.data.is_following).toBe(true);
    });
  });
});
