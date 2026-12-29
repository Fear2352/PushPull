"use client";

import { useCallback } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { follow, unfollow } from "@/lib/api/users";
import type { UserProfile } from "@/lib/types";

interface UserProfileWrapped {
  data: UserProfile;
}

/**
 * Reusable optimistic follow/unfollow mutation for a single target user.
 *
 * Used by: the user profile page header (Phase 8.1), the followers list
 * (Phase 8.2), the following list (Phase 8.3), and the activity feed
 * profile chips (Phase 8.9). All consumers share the same optimistic
 * pattern, so the cache writes and rollbacks live here once.
 *
 * Optimistic strategy:
 * - Cancel any in-flight `["user", "profile", username]` query.
 * - Snapshot the current cache entry, then write a new one with
 *   `is_following` flipped and `follower_count` adjusted by ±1.
 * - On error, restore the snapshot.
 * - On settle, invalidate the profile + followers + following queries
 *   so the canonical server values become the source of truth on the
 *   next read.
 *
 * The hook does NOT toast on success — the calling component decides
 * whether the change is worth surfacing. It does NOT toast on error
 * either, because the global MutationCache (`lib/queryClient.ts`)
 * already handles transient failures with the retry indicator.
 */
export function useFollowMutation(username: string) {
  const queryClient = useQueryClient();

  const mutation = useMutation({
    mutationFn: (next: boolean) =>
      next ? follow(username) : unfollow(username),
    onMutate: async (next: boolean) => {
      const profileKey = ["user", "profile", username] as const;
      await queryClient.cancelQueries({ queryKey: profileKey });
      const previous = queryClient.getQueryData<UserProfileWrapped>(profileKey);
      queryClient.setQueryData<UserProfileWrapped | undefined>(
        profileKey,
        (old) => {
          if (!old) return old;
          return {
            ...old,
            data: {
              ...old.data,
              is_following: next,
              follower_count: Math.max(
                0,
                old.data.follower_count + (next ? 1 : -1)
              ),
            },
          };
        }
      );
      return { previous };
    },
    onError: (_err, _next, context) => {
      if (context?.previous !== undefined) {
        queryClient.setQueryData(
          ["user", "profile", username],
          context.previous
        );
      }
    },
    onSettled: () => {
      // Phase 65 / MT-172. Both profile + list queries are keyed by a
      // username — but it's the *viewed-user's* username on profile,
      // and the *list-owner's* username on the follow lists, neither
      // of which is the follow target's username on its own. Drop the
      // trailing username segment on every invalidation so the
      // prefix-match refetches every cached profile, every cached
      // followers list, and every cached following list — regardless of
      // whose page is open. The cost is small (a handful of paged
      // refetches) and the benefit is correctness across every entry
      // point: profile header, followers list, following list, and the
      // viewer's own follower/following counts.
      queryClient.invalidateQueries({ queryKey: ["user", "profile"] });
      queryClient.invalidateQueries({ queryKey: ["user", "followers"] });
      queryClient.invalidateQueries({ queryKey: ["user", "following"] });
    },
  });

  const toggle = useCallback(
    (currentlyFollowing: boolean) => {
      if (mutation.isPending) return;
      mutation.mutate(!currentlyFollowing);
    },
    [mutation]
  );

  return {
    toggle,
    isPending: mutation.isPending,
    isError: mutation.isError,
  };
}
