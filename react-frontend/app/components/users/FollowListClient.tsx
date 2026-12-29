"use client";

import { Suspense, useCallback, useMemo } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import axios from "axios";
import { Users, UserX } from "lucide-react";
import { BackLink } from "@/components/ui/BackLink";
import { PageHeader } from "@/components/ui/PageHeader";
import { EmptyState } from "@/components/assets/EmptyState";
import { UserListItem } from "@/components/users/UserListItem";
import {
  getFollowers,
  getFollowing,
  getUserProfile,
} from "@/lib/api/users";
import { useAuth } from "@/lib/context/AuthContext";
import { STALE_TIMES } from "@/lib/queryClient";
import type { FollowUser, PaginatedResponse } from "@/lib/types";

const PER_PAGE = 24;

type ListKind = "followers" | "following";

const TITLE: Record<ListKind, (username: string) => string> = {
  followers: (u) => `@${u} · Followers`,
  following: (u) => `@${u} · Following`,
};

const EMPTY_MESSAGE: Record<ListKind, (isSelf: boolean, username: string) => string> = {
  followers: (isSelf, username) =>
    isSelf
      ? "Nobody follows you yet."
      : `@${username} doesn't have any followers yet.`,
  following: (isSelf, username) =>
    isSelf
      ? "You aren't following anyone yet."
      : `@${username} isn't following anyone yet.`,
};

export function FollowListClient({
  username,
  kind,
}: {
  username: string;
  kind: ListKind;
}) {
  return (
    <Suspense
      fallback={
        <section className="user-list-page">
          <div className="user-list-loading" role="status" aria-busy="true">
            Loading...
          </div>
        </section>
      }
    >
      <FollowListInner username={username} kind={kind} />
    </Suspense>
  );
}

function FollowListInner({
  username,
  kind,
}: {
  username: string;
  kind: ListKind;
}) {
  const { user: authUser } = useAuth();
  const router = useRouter();
  const searchParams = useSearchParams();

  const pageParam = Number(searchParams.get("page") ?? "1");
  const page = Number.isInteger(pageParam) && pageParam > 0 ? pageParam : 1;

  // Fetch the profile alongside the list so we can show the username header
  // and detect "self" without requiring an extra round trip from the parent.
  const profileQuery = useQuery({
    queryKey: ["user", "profile", username],
    queryFn: () => getUserProfile(username).then((res) => res.data),
    staleTime: STALE_TIMES.profile,
    retry: (failureCount, error) => {
      if (axios.isAxiosError(error) && error.response?.status === 404) {
        return false;
      }
      return failureCount < 1;
    },
  });

  const listFetcher = useMemo(
    () => () =>
      (kind === "followers"
        ? getFollowers(username, { page, per_page: PER_PAGE })
        : getFollowing(username, { page, per_page: PER_PAGE })
      ).then((res) => res.data as PaginatedResponse<FollowUser>),
    [kind, username, page]
  );

  const listQuery = useQuery({
    queryKey: ["user", kind, username, page],
    queryFn: listFetcher,
    staleTime: STALE_TIMES.library,
    placeholderData: keepPreviousData,
    enabled: profileQuery.isSuccess,
  });

  const updateParams = useCallback(
    (mutator: (next: URLSearchParams) => void) => {
      const next = new URLSearchParams(searchParams.toString());
      mutator(next);
      const qs = next.toString();
      router.replace(qs ? `?${qs}` : "?");
    },
    [router, searchParams]
  );

  const setPage = (nextPage: number) => {
    updateParams((next) => {
      if (nextPage > 1) {
        next.set("page", String(nextPage));
      } else {
        next.delete("page");
      }
    });
  };

  if (profileQuery.isError) {
    const status =
      axios.isAxiosError(profileQuery.error) &&
      profileQuery.error.response?.status === 404
        ? 404
        : 500;
    return (
      <section className="user-list-page">
        <EmptyState
          icon={<UserX size={32} aria-hidden="true" />}
          title={status === 404 ? "User not found" : "Couldn't load user"}
          message={
            status === 404
              ? `No user with the username "${username}".`
              : "Something went wrong. Please try again."
          }
          action={{ label: "Back to feed", href: "/feed" }}
        />
      </section>
    );
  }

  if (profileQuery.isLoading || !profileQuery.data) {
    return (
      <section className="user-list-page">
        <div className="user-list-loading" role="status" aria-busy="true">
          Loading...
        </div>
      </section>
    );
  }

  const profile = profileQuery.data.data;
  const isSelfList = authUser !== null && authUser.id === profile.id;
  const items = listQuery.data?.data ?? [];
  const totalPages = listQuery.data?.last_page ?? 1;

  return (
    <section className="user-list-page">
      <PageHeader
        title={TITLE[kind](profile.username)}
        actions={
          <BackLink href={`/users/${profile.username}`} label="profile" />
        }
      />

      {listQuery.isError ? (
        <div className="user-list-error" role="alert">
          Couldn&apos;t load the list. Please try again.
        </div>
      ) : listQuery.isLoading ? (
        <div className="user-list-loading" role="status" aria-busy="true">
          Loading users...
        </div>
      ) : items.length === 0 ? (
        <EmptyState
          icon={<Users size={32} aria-hidden="true" />}
          message={EMPTY_MESSAGE[kind](isSelfList, profile.username)}
        />
      ) : (
        <ul className="user-list">
          {items.map((u) => (
            <UserListItem
              key={u.id}
              user={u}
              isSelf={authUser !== null && authUser.id === u.id}
              authViewerExists={authUser !== null}
              // Phase 65 / MT-172. Backend `FollowResource` now projects
              // a per-row `is_following` boolean (EXISTS subquery keyed on
              // the auth viewer); guests get `false`. The button label and
              // the click verb (POST follow / DELETE unfollow) are both
              // driven by this flag.
              currentlyFollowing={u.is_following}
            />
          ))}
        </ul>
      )}

      {totalPages > 1 ? (
        <nav className="user-list-pagination" aria-label="Pagination">
          <button
            type="button"
            className="btn-ghost"
            onClick={() => setPage(page - 1)}
            disabled={page <= 1 || listQuery.isFetching}
          >
            Previous
          </button>
          <span className="user-list-page-info" aria-live="polite">
            Page {page} of {totalPages}
          </span>
          <button
            type="button"
            className="btn-ghost"
            onClick={() => setPage(page + 1)}
            disabled={page >= totalPages || listQuery.isFetching}
          >
            Next
          </button>
        </nav>
      ) : null}
    </section>
  );
}
