import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { useEffect } from "react";
import { render, cleanup, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

vi.mock("@/lib/api/users", () => ({
  follow: vi.fn(),
  unfollow: vi.fn(),
}));

import { useFollowMutation } from "@/lib/hooks/useFollowMutation";
import * as usersApi from "@/lib/api/users";

function harness(client: QueryClient) {
  function Wrapper({ children }: { children: React.ReactNode }) {
    return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  }
  return Wrapper;
}

function HookProbe({
  username,
  currentlyFollowing,
}: {
  username: string;
  /**
   * The current follow state. The probe calls `toggle(currentlyFollowing)`,
   * which fires the OPPOSITE action — i.e. passing `false` triggers a
   * follow, passing `true` triggers an unfollow.
   */
  currentlyFollowing: boolean | null;
}) {
  const f = useFollowMutation(username);
  // Fire exactly once on mount.
  useEffect(() => {
    if (currentlyFollowing !== null) {
      f.toggle(currentlyFollowing);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return null;
}

const PROFILE_KEY = ["user", "profile", "alice"] as const;

function seedProfile(client: QueryClient, follower_count: number, is_following: boolean) {
  client.setQueryData(PROFILE_KEY, {
    data: {
      id: 7,
      username: "alice",
      bio: null,
      created_at: "2026-04-01T00:00:00.000Z",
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

describe("useFollowMutation", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });
  afterEach(() => {
    cleanup();
  });

  it("optimistically increments follower_count and flips is_following", async () => {
    const client = new QueryClient({
      defaultOptions: { mutations: { retry: false } },
    });
    seedProfile(client, 10, false);
    vi.mocked(usersApi.follow).mockResolvedValue({} as never);

    render(<HookProbe username="alice" currentlyFollowing={false} />, {
      wrapper: harness(client),
    });

    await waitFor(() => {
      const cached = client.getQueryData<{
        data: { follower_count: number; is_following: boolean };
      }>(PROFILE_KEY);
      expect(cached?.data.follower_count).toBe(11);
      expect(cached?.data.is_following).toBe(true);
    });
    expect(usersApi.follow).toHaveBeenCalledWith("alice");
    expect(usersApi.unfollow).not.toHaveBeenCalled();
  });

  it("optimistically decrements follower_count and flips is_following on unfollow", async () => {
    const client = new QueryClient({
      defaultOptions: { mutations: { retry: false } },
    });
    seedProfile(client, 10, true);
    vi.mocked(usersApi.unfollow).mockResolvedValue({} as never);

    render(<HookProbe username="alice" currentlyFollowing={true} />, {
      wrapper: harness(client),
    });

    await waitFor(() => {
      const cached = client.getQueryData<{
        data: { follower_count: number; is_following: boolean };
      }>(PROFILE_KEY);
      expect(cached?.data.follower_count).toBe(9);
      expect(cached?.data.is_following).toBe(false);
    });
    expect(usersApi.unfollow).toHaveBeenCalledWith("alice");
  });

  it("rolls back the cache when the API call fails", async () => {
    const client = new QueryClient({
      defaultOptions: { mutations: { retry: false } },
    });
    seedProfile(client, 10, false);
    vi.mocked(usersApi.follow).mockRejectedValue(new Error("network down"));

    render(<HookProbe username="alice" currentlyFollowing={false} />, {
      wrapper: harness(client),
    });

    await waitFor(() => {
      const cached = client.getQueryData<{
        data: { follower_count: number; is_following: boolean };
      }>(PROFILE_KEY);
      expect(cached?.data.follower_count).toBe(10);
      expect(cached?.data.is_following).toBe(false);
    });
  });

  it("does not go below zero on follower_count", async () => {
    const client = new QueryClient({
      defaultOptions: { mutations: { retry: false } },
    });
    seedProfile(client, 0, true); // intentionally inconsistent — already following with 0 followers
    vi.mocked(usersApi.unfollow).mockResolvedValue({} as never);

    render(<HookProbe username="alice" currentlyFollowing={true} />, {
      wrapper: harness(client),
    });

    await waitFor(() => {
      const cached = client.getQueryData<{
        data: { follower_count: number };
      }>(PROFILE_KEY);
      expect(cached?.data.follower_count).toBe(0);
    });
  });
});
