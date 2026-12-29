"use client";

import { Newspaper, Loader2 } from "lucide-react";
import { PageHeader } from "@/components/ui/PageHeader";
import { EmptyState } from "@/components/assets/EmptyState";
import { RepoRow } from "@/components/library/RepoRow";
import { useAuth } from "@/lib/context/AuthContext";
import { useCursorPagination } from "@/lib/hooks/useCursorPagination";
import { getFeed, type FeedItem } from "@/lib/api/discover";
import { STALE_TIMES } from "@/lib/queryClient";
import { repoUrl } from "@/lib/urls/repoUrls";
import type { RepoKind } from "@/lib/urls/repoUrls";

const PER_PAGE = 20;

const FEED_TYPE_TO_KIND: Record<FeedItem["type"], RepoKind> = {
  exercise: "exercises",
  exercise_bundle: "bundles",
  workout: "workouts",
  program: "programs",
};

export default function FeedPage() {
  const { user: viewer } = useAuth();
  const viewerId = viewer?.id ?? null;
  const {
    data,
    fetchNextPage,
    hasNextPage,
    isFetchingNextPage,
    isLoading,
    error,
  } = useCursorPagination<FeedItem>({
    queryKey: ["feed", PER_PAGE],
    queryFn: (cursor) => getFeed({ cursor, per_page: PER_PAGE }),
    staleTime: STALE_TIMES.library,
  });

  return (
    <section className="app-page feed-page">
      <PageHeader
        title="Feed"
        description="Recent activity from people you follow."
      />

      {error ? (
        <div className="feed-error" role="alert">
          Couldn&apos;t load your feed. Please try again.
        </div>
      ) : isLoading ? (
        <div className="feed-loading" role="status" aria-busy="true">
          Loading feed...
        </div>
      ) : data.length === 0 ? (
        <EmptyState
          icon={<Newspaper size={32} aria-hidden="true" />}
          title="Your feed is empty"
          message="Follow users to see their public activity here."
          action={{ label: "Discover users", href: "/discover" }}
        />
      ) : (
        <>
          <ul className="feed-list">
            {data.map((entry, index) => {
              const item = entry.item;
              const kind = FEED_TYPE_TO_KIND[entry.type];
              const roleLabel =
                viewerId !== null && item.creator.id === viewerId
                  ? "Owner"
                  : undefined;
              const flags: { label: string; variant?: "fork" }[] = [];
              if ("is_forked" in item && item.is_forked) {
                flags.push({ label: "Forked", variant: "fork" });
              }
              // MT-163: render RepoRow directly — its root is already
              // <li className="repo-row">. The previous wrapper <li> caused
              // a `<li> cannot be a descendant of <li>` DOM nesting violation.
              return (
                <RepoRow
                  key={`${entry.type}-${item.id}-${index}`}
                  type={kind}
                  href={repoUrl(kind, item.creator.username, item.slug)}
                  name={item.name}
                  description={item.description}
                  creatorUsername={item.creator.username}
                  visibility={item.visibility}
                  starsCount={item.stars_count}
                  forksCount={item.forks_count}
                  roleLabel={roleLabel}
                  flags={flags}
                  updatedAt={entry.created_at}
                />
              );
            })}
          </ul>

          {hasNextPage ? (
            <div className="feed-load-more">
              <button
                type="button"
                className="btn-ghost"
                onClick={() => fetchNextPage()}
                disabled={isFetchingNextPage}
              >
                {isFetchingNextPage ? (
                  <>
                    <Loader2 size={14} aria-hidden="true" className="spin" />
                    Loading...
                  </>
                ) : (
                  "Load more"
                )}
              </button>
            </div>
          ) : null}
        </>
      )}
    </section>
  );
}
