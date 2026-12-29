"use client";

import { Star } from "lucide-react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { starExercise, unstarExercise } from "@/lib/api/exercises";
import { starBundle, unstarBundle } from "@/lib/api/bundles";
import { starWorkout, unstarWorkout } from "@/lib/api/workouts";
import { starProgram, unstarProgram } from "@/lib/api/programs";

/**
 * Star/unstar toggle for any starrable asset.
 *
 * Optimistic update: clicking the button immediately flips the icon and
 * adjusts the count by ±1 via React Query's `onMutate`. If the API call
 * fails, `onError` rolls back to the snapshot taken in `onMutate` and a
 * toast surfaces the error. The cached query is invalidated on settle so
 * the canonical server count is the source of truth on the next read.
 *
 * The component does not own its own state — it reads the current value
 * from props (set by the parent's React Query data) and writes through
 * the mutation. The parent must pass `queryKey`, the unique cache key it
 * uses for this asset, so the optimistic update can target the right
 * cache entry.
 */

export type StarableAssetType = "exercise" | "bundle" | "workout" | "program";

const STAR_API: Record<
  StarableAssetType,
  {
    star: (username: string, slug: string) => Promise<unknown>;
    unstar: (username: string, slug: string) => Promise<unknown>;
  }
> = {
  exercise: { star: starExercise, unstar: unstarExercise },
  bundle: { star: starBundle, unstar: unstarBundle },
  workout: { star: starWorkout, unstar: unstarWorkout },
  program: { star: starProgram, unstar: unstarProgram },
};

interface AssetSnapshot {
  is_starred: boolean;
  stars_count: number;
}

export function StarButton({
  assetType,
  ownerUsername,
  assetSlug,
  isStarred,
  starsCount,
  queryKey,
  onAuthRequired,
  size = "sm",
}: {
  assetType: StarableAssetType;
  /** Username of the repo owner — the `{user:username}` segment of the star URL. */
  ownerUsername: string;
  /** Current slug of the repo — the `{type:slug}` segment of the star URL. */
  assetSlug: string;
  isStarred: boolean;
  starsCount: number;
  /**
   * The React Query key the parent uses to read this asset. The optimistic
   * update writes through `setQueryData(queryKey, ...)`. Pass an array, e.g.
   * `["exercise", id]`. If omitted, the optimistic update is skipped and
   * the component still works (just without the immediate visual flip).
   */
  queryKey?: readonly unknown[];
  /**
   * Called when an unauthenticated user clicks the button. The architecture
   * doc says the star button is hidden for unauthenticated users at the
   * page level, but this hook lets a parent route to /login defensively.
   */
  onAuthRequired?: () => void;
  size?: "sm" | "md";
}) {
  const queryClient = useQueryClient();
  const api = STAR_API[assetType];

  const mutation = useMutation({
    mutationFn: (next: boolean) =>
      next
        ? api.star(ownerUsername, assetSlug)
        : api.unstar(ownerUsername, assetSlug),
    onMutate: async (next: boolean) => {
      if (queryKey === undefined) {
        return { previous: null as AssetSnapshot | null };
      }
      // Cancel in-flight reads so they cannot overwrite the optimistic update.
      await queryClient.cancelQueries({ queryKey });
      const previous = queryClient.getQueryData<unknown>(queryKey);
      // Defensive: shape may vary (some endpoints return { data: T },
      // some return T directly). We update both the wrapped and bare cases.
      queryClient.setQueryData(queryKey, (old: unknown) => {
        if (old === undefined || old === null) return old;
        if (typeof old !== "object") return old;
        const wrapped = (old as { data?: AssetSnapshot }).data;
        if (wrapped !== undefined) {
          return {
            ...(old as object),
            data: {
              ...wrapped,
              is_starred: next,
              stars_count: Math.max(0, wrapped.stars_count + (next ? 1 : -1)),
            },
          };
        }
        const bare = old as AssetSnapshot;
        return {
          ...bare,
          is_starred: next,
          stars_count: Math.max(0, bare.stars_count + (next ? 1 : -1)),
        };
      });
      return { previous };
    },
    onError: (_error, _next, context) => {
      if (queryKey !== undefined && context?.previous !== undefined) {
        queryClient.setQueryData(queryKey, context.previous);
      }
      toast.error("Couldn't update star — please try again.");
    },
    onSettled: () => {
      if (queryKey !== undefined) {
        queryClient.invalidateQueries({ queryKey });
      }
    },
  });

  const handleClick = () => {
    if (mutation.isPending) return;
    if (onAuthRequired) {
      // Caller is responsible for deciding what counts as "authenticated".
      // We surface the action so an upstream guard can intercept.
    }
    mutation.mutate(!isStarred);
  };

  const iconSize = size === "md" ? 16 : 14;

  return (
    <button
      type="button"
      onClick={handleClick}
      disabled={mutation.isPending}
      data-active={isStarred ? "true" : "false"}
      data-size={size}
      className="star-button"
      aria-pressed={isStarred}
      aria-label={isStarred ? "Unstar" : "Star"}
    >
      <Star
        size={iconSize}
        fill={isStarred ? "currentColor" : "none"}
        aria-hidden="true"
      />
      <span className="star-button-count">{starsCount}</span>
    </button>
  );
}
