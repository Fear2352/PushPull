"use client";

import { Suspense, useCallback, useMemo } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import {
  useInfiniteQuery,
  useMutation,
  useQueryClient,
  type InfiniteData,
} from "@tanstack/react-query";
import { toast } from "sonner";
import { Star } from "lucide-react";
import { PageHeader } from "@/components/ui/PageHeader";
import { EmptyState } from "@/components/assets/EmptyState";
import { UnifiedFilterPanel } from "@/components/filters/UnifiedFilterPanel";
import { RepoRow } from "@/components/library/RepoRow";
import { useAuth } from "@/lib/context/AuthContext";
import { getStarredAssets } from "@/lib/api/stars";
import { starExercise, unstarExercise } from "@/lib/api/exercises";
import { starBundle, unstarBundle } from "@/lib/api/bundles";
import { starWorkout, unstarWorkout } from "@/lib/api/workouts";
import { starProgram, unstarProgram } from "@/lib/api/programs";
import { STALE_TIMES } from "@/lib/queryClient";
import { repoUrl, type RepoKind } from "@/lib/urls/repoUrls";
import type {
  StarredAssetsResponse,
  StarredItem,
  StarrableType,
} from "@/lib/api/stars";

const ALL_REPO_KINDS: readonly RepoKind[] = [
  "exercises",
  "bundles",
  "workouts",
  "programs",
];

const REPO_KIND_LABELS: Record<RepoKind, string> = {
  exercises: "Exercises",
  bundles: "Bundles",
  workouts: "Workouts",
  programs: "Programs",
};

/**
 * Starred assets page (`/starred`).
 *
 * Filter chips at the top map to the `?type=` URL search param. The list
 * is offset-paginated via `useInfiniteQuery` with a "Load more" button at
 * the bottom — the backend response uses Laravel's default paginator
 * shape (`{data, meta, links}`), NOT the flat `PaginatedResponse<T>`
 * used elsewhere.
 *
 * Unstar UX: clicking the filled star on a card optimistically removes
 * the row from every loaded page and shows a toast with an "Undo"
 * action. Confirming Undo re-stars the asset. The backend invalidation
 * happens on `onSettled` so the canonical list is the source of truth.
 *
 * Architecture doc → "Starred (`/starred`)" + "Optimistic Updates" + the
 * existing `StarButton` for the per-detail-page pattern.
 */

const STARRABLE_VALUES = new Set<StarrableType>([
  "exercise",
  "exercise_bundle",
  "workout",
  "program",
]);

const TYPE_TO_REPO_KIND: Record<StarrableType, RepoKind> = {
  exercise: "exercises",
  exercise_bundle: "bundles",
  workout: "workouts",
  program: "programs",
};

const REPO_KIND_TO_TYPE: Record<RepoKind, StarrableType> = {
  exercises: "exercise",
  bundles: "exercise_bundle",
  workouts: "workout",
  programs: "program",
};

function parseUrlTypes(raw: string | null): Set<RepoKind> {
  if (raw === null || raw.trim() === "") {
    return new Set(ALL_REPO_KINDS);
  }
  const out = new Set<RepoKind>();
  for (const part of raw.split(",")) {
    const trimmed = part.trim() as StarrableType;
    if (!STARRABLE_VALUES.has(trimmed)) continue;
    out.add(TYPE_TO_REPO_KIND[trimmed]);
  }
  return out.size > 0 ? out : new Set(ALL_REPO_KINDS);
}


const STAR_API: Record<
  StarrableType,
  {
    star: (username: string, slug: string) => Promise<unknown>;
    unstar: (username: string, slug: string) => Promise<unknown>;
  }
> = {
  exercise: { star: starExercise, unstar: unstarExercise },
  exercise_bundle: { star: starBundle, unstar: unstarBundle },
  workout: { star: starWorkout, unstar: unstarWorkout },
  program: { star: starProgram, unstar: unstarProgram },
};

interface StarKey {
  type: StarrableType;
  username: string;
  slug: string;
  /** Kept for optimistic-update identity matching in the list. */
  id: number;
}

function makeQueryKey(
  types: ReadonlySet<RepoKind>,
): readonly unknown[] {
  const sorted = Array.from(types).sort();
  return ["starred", sorted.join(",")];
}

export default function StarredClient() {
  return (
    <Suspense
      fallback={
        <section className="app-page starred-page">
          <PageHeader title="Starred" />
          <div className="library-loading" role="status">
            Loading...
          </div>
        </section>
      }
    >
      <StarredClientInner />
    </Suspense>
  );
}

function StarredClientInner() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const queryClient = useQueryClient();
  const { user: viewer } = useAuth();
  const viewerId = viewer?.id ?? null;

  const types = useMemo(
    () => parseUrlTypes(searchParams.get("type")),
    [searchParams],
  );

  const toggleType = useCallback(
    (kind: RepoKind) => {
      const params = new URLSearchParams(searchParams.toString());
      const current = parseUrlTypes(params.get("type"));
      if (current.has(kind)) {
        current.delete(kind);
      } else {
        current.add(kind);
      }
      const arr = Array.from(current);
      if (arr.length === 0 || arr.length === ALL_REPO_KINDS.length) {
        params.delete("type");
      } else {
        params.set(
          "type",
          arr.map((k) => REPO_KIND_TO_TYPE[k]).join(","),
        );
      }
      const queryString = params.toString();
      router.replace(queryString ? `?${queryString}` : "?");
    },
    [router, searchParams],
  );

  const queryKey = useMemo(() => makeQueryKey(types), [types]);

  const typeParam = useMemo(() => {
    if (types.size === 0 || types.size === ALL_REPO_KINDS.length) {
      return undefined;
    }
    return Array.from(types)
      .map((k) => REPO_KIND_TO_TYPE[k])
      .join(",");
  }, [types]);

  const query = useInfiniteQuery({
    queryKey,
    queryFn: ({ pageParam }) =>
      getStarredAssets({
        type: typeParam,
        page: pageParam as number,
      }).then((res) => res.data),
    initialPageParam: 1,
    getNextPageParam: (lastPage: StarredAssetsResponse) => {
      const { current_page, last_page } = lastPage.meta;
      return current_page < last_page ? current_page + 1 : undefined;
    },
    staleTime: STALE_TIMES.library,
  });

  // Flatten + dedupe by (type, id) so a re-fetch that includes the same
  // item from a deleted-and-restored page doesn't render twice.
  const items = useMemo(() => {
    const seen = new Set<string>();
    const out: StarredItem[] = [];
    for (const page of query.data?.pages ?? []) {
      for (const star of page.data) {
        const key = `${star.type}:${star.item.id}`;
        if (seen.has(key)) continue;
        seen.add(key);
        out.push(star);
      }
    }
    return out;
  }, [query.data]);

  const unstarMutation = useMutation({
    mutationFn: (key: StarKey) => STAR_API[key.type].unstar(key.username, key.slug),
    onMutate: async (key: StarKey) => {
      await queryClient.cancelQueries({ queryKey });
      const previous = queryClient.getQueryData<
        InfiniteData<StarredAssetsResponse>
      >(queryKey);
      // Remove the item from every loaded page.
      queryClient.setQueryData<InfiniteData<StarredAssetsResponse>>(
        queryKey,
        (old) => {
          if (old === undefined) return old;
          return {
            ...old,
            pages: old.pages.map((page) => ({
              ...page,
              data: page.data.filter(
                (s) => !(s.type === key.type && s.item.id === key.id)
              ),
              meta: {
                ...page.meta,
                total: Math.max(0, page.meta.total - 1),
              },
            })),
          };
        }
      );
      return { previous };
    },
    onError: (_err, _vars, context) => {
      if (context?.previous !== undefined) {
        queryClient.setQueryData(queryKey, context.previous);
      }
      toast.error("Couldn't unstar — please try again.");
    },
    onSuccess: (_data, key) => {
      const undo = () => reStarMutation.mutate(key);
      toast.success("Unstarred", {
        action: { label: "Undo", onClick: undo },
      });
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey });
    },
  });

  const reStarMutation = useMutation({
    mutationFn: (key: StarKey) => STAR_API[key.type].star(key.username, key.slug),
    onError: () => {
      toast.error("Couldn't restore the star — please try again.");
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey });
    },
  });

  const isEmpty = !query.isLoading && items.length === 0;

  // Active-filter count for the collapsible summary. Starred only
  // exposes the type pills today (search / sort / starredDate are
  // backend-unsupported per the Phase 27.4.2 deferral note), so the
  // count is non-zero exactly when the user has narrowed the type set
  // from "all" to a strict subset.
  const activeFilterCount =
    types.size > 0 && types.size < ALL_REPO_KINDS.length ? 1 : 0;

  return (
    <section className="app-page starred-page">
      <PageHeader
        title="Starred"
        description="Assets you have starred from across the platform."
      />

      <div className="starred-layout">
        <UnifiedFilterPanel<string, RepoKind>
          ariaLabel="Starred filters"
          activeFilterCount={activeFilterCount}
          types={{
            value: types,
            options: ALL_REPO_KINDS,
            labels: REPO_KIND_LABELS,
            onToggle: toggleType,
            ariaLabel: "Asset types",
          }}
        />

        <div className="starred-results">
          {query.error ? (
            <div className="library-error" role="alert">
              Couldn&apos;t load your starred assets. Please try again.
            </div>
          ) : null}

          {query.isLoading ? (
            <div className="library-loading" role="status" aria-busy="true">
              Loading starred assets...
            </div>
          ) : isEmpty ? (
            <EmptyState
              icon={<Star size={32} aria-hidden="true" />}
              title="No starred assets"
              message="Star an exercise, bundle, workout, or program from its detail page to keep it here for quick access."
            />
          ) : (
            <ul className="repo-row-list" data-pending-parent="true">
              {items.map((star) => {
                const cardKey = `${star.type}:${star.item.id}`;
                const repoKind = TYPE_TO_REPO_KIND[star.type];
                const href = repoUrl(
                  repoKind,
                  star.item.creator.username,
                  star.item.slug,
                );
                const isPending =
                  unstarMutation.isPending &&
                  unstarMutation.variables?.type === star.type &&
                  unstarMutation.variables?.id === star.item.id;
                const roleLabel =
                  viewerId !== null && star.item.creator.id === viewerId
                    ? "Owner"
                    : undefined;
                return (
                  <RepoRow
                    key={cardKey}
                    type={repoKind}
                    href={href}
                    name={star.item.name}
                    description={star.item.description}
                    creatorUsername={star.item.creator.username}
                    visibility={star.item.visibility}
                    starsCount={star.item.stars_count}
                    forksCount={star.item.forks_count}
                    roleLabel={roleLabel}
                    updatedAt={star.item.updated_at}
                    actions={
                      <button
                        type="button"
                        className="repo-row-action-btn starred-unstar-button"
                        aria-label={`Unstar ${star.item.name}`}
                        data-pending={isPending ? "true" : "false"}
                        disabled={isPending}
                        onClick={() => {
                          if (unstarMutation.isPending) return;
                          unstarMutation.mutate({
                            type: star.type,
                            username: star.item.creator.username,
                            slug: star.item.slug,
                            id: star.item.id,
                          });
                        }}
                      >
                        <Star size={14} fill="currentColor" aria-hidden="true" />
                      </button>
                    }
                  />
                );
              })}
            </ul>
          )}

          {query.hasNextPage ? (
            <div className="discover-load-more">
              <button
                type="button"
                className="btn-ghost"
                onClick={() => query.fetchNextPage()}
                disabled={query.isFetchingNextPage}
              >
                {query.isFetchingNextPage ? "Loading..." : "Load more"}
              </button>
            </div>
          ) : null}
        </div>
      </div>
    </section>
  );
}
