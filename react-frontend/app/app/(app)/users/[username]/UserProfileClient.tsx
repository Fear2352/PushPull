"use client";

import { Suspense, useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import {
  UserPlus,
  UserMinus,
  Pencil,
  UserX,
  Search,
  Dumbbell,
} from "lucide-react";
import axios from "axios";
import { PageHeader } from "@/components/ui/PageHeader";
import { EmptyState } from "@/components/assets/EmptyState";
import { RepoRow } from "@/components/library/RepoRow";
import { Pagination } from "@/components/library/Pagination";
import { UnifiedFilterPanel } from "@/components/filters/UnifiedFilterPanel";
import { getUserProfile } from "@/lib/api/users";
import { getUserLibrary } from "@/lib/api/library";
import { useAuth } from "@/lib/context/AuthContext";
import { useFollowMutation } from "@/lib/hooks/useFollowMutation";
import { useDebouncedValue } from "@/lib/hooks/useDebouncedValue";
import { useStickyPerPage } from "@/lib/hooks/useStickyPerPage";
import {
  useCategories,
  useMuscleGroups,
  useMuscles,
} from "@/lib/hooks/useLookups";
import { STALE_TIMES } from "@/lib/queryClient";
import { repoUrl } from "@/lib/urls/repoUrls";
import { ASSET_TYPES, type AssetType } from "@/lib/types/discover";
import type { PaginatedResponse } from "@/lib/types";
import type { LibraryItem } from "@/lib/types/librarySchema";
import {
  DEFAULT_PER_PAGE,
  PER_PAGE_STORAGE_KEY,
  USER_PROFILE_TYPE_TO_KIND,
  activeFilterCount as computeActiveFilterCount,
  hasAnyFilterExceptScope,
  parseUserProfileUrl,
  serializeUserProfileUrl,
  userProfileStateToApiParams,
  type UserProfileScope,
  type UserProfileSort,
  type UserProfileUrlState,
  type UserProfileVisibility,
} from "./userProfileFilters";

const TYPE_LABELS: Record<AssetType, string> = {
  exercise: "Exercises",
  bundle: "Bundles",
  workout: "Workouts",
  program: "Programs",
};

const SORT_OPTIONS: ReadonlyArray<{ value: UserProfileSort; label: string }> = [
  { value: "newest", label: "Newest" },
  { value: "oldest", label: "Oldest" },
  { value: "recently_updated", label: "Recently updated" },
  { value: "alphabetical", label: "Alphabetical" },
  { value: "most_starred", label: "Most starred" },
  { value: "most_forked", label: "Most forked" },
  { value: "relevance", label: "Relevance" },
];

const VISIBILITY_OPTIONS: ReadonlyArray<{
  value: UserProfileVisibility | "";
  label: string;
}> = [
  { value: "", label: "All" },
  { value: "public", label: "Public" },
  { value: "unlisted", label: "Unlisted" },
  { value: "private", label: "Private" },
];

export default function UserProfileClient({ username }: { username: string }) {
  return (
    <Suspense
      fallback={
        <section className="user-profile-page">
          <div className="user-profile-loading" role="status" aria-busy="true">
            Loading profile...
          </div>
        </section>
      }
    >
      <UserProfileInner username={username} />
    </Suspense>
  );
}

function UserProfileInner({ username }: { username: string }) {
  const { user: authUser } = useAuth();
  const viewerId = authUser?.id ?? null;
  const router = useRouter();
  const searchParams = useSearchParams();

  // ── Profile query ────────────────────────────────────────────────────────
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

  const profile = profileQuery.data?.data;
  const isOwnProfile = authUser !== null && profile?.id === authUser.id;
  const canFollow = authUser !== null && !isOwnProfile;

  // ── Follow / Unfollow mutation (optimistic, shared hook) ─────────────────
  const followMutation = useFollowMutation(username);

  const onToggleFollow = useCallback(() => {
    if (!profile) return;
    followMutation.toggle(profile.is_following === true);
  }, [followMutation, profile]);

  // ── URL → state ───────────────────────────────────────────────────────
  const urlState = useMemo<UserProfileUrlState>(
    () => parseUserProfileUrl(new URLSearchParams(searchParams.toString())),
    [searchParams],
  );

  // ── Sticky per-page ───────────────────────────────────────────────────
  const { value: perPage, setStickyValue: setStickyPerPage } = useStickyPerPage(
    PER_PAGE_STORAGE_KEY,
    DEFAULT_PER_PAGE,
    urlState.perPage,
  );

  // ── Debounced search ──────────────────────────────────────────────────
  const [searchInput, setSearchInput] = useState(urlState.search);
  const [lastSeenSearch, setLastSeenSearch] = useState(urlState.search);
  if (urlState.search !== lastSeenSearch) {
    setLastSeenSearch(urlState.search);
    setSearchInput(urlState.search);
  }
  const debouncedSearch = useDebouncedValue(searchInput, 300);

  // ── URL update helpers ────────────────────────────────────────────────
  const pushUrl = useCallback(
    (next: UserProfileUrlState) => {
      const qs = serializeUserProfileUrl(next).toString();
      router.replace(qs.length > 0 ? `?${qs}` : "?");
    },
    [router],
  );

  const mutate = useCallback(
    (patch: Partial<UserProfileUrlState>, opts?: { resetPage?: boolean }) => {
      const next: UserProfileUrlState = { ...urlState, ...patch };
      if (opts?.resetPage !== false) next.page = 1;
      pushUrl(next);
    },
    [urlState, pushUrl],
  );

  useEffect(() => {
    if (debouncedSearch === urlState.search) return;
    const handle = setTimeout(() => {
      mutate({ search: debouncedSearch });
    }, 0);
    return () => clearTimeout(handle);
  }, [debouncedSearch, urlState.search, mutate]);

  // ── Lookups ───────────────────────────────────────────────────────────
  const muscles = useMuscles();
  const muscleGroups = useMuscleGroups();
  const categories = useCategories();
  const muscleNames = useMemo(() => {
    const groupNames = (muscleGroups.data ?? []).map((g) => g.name);
    const atomicNames = (muscles.data ?? []).map((m) => m.name);
    return [...groupNames, ...atomicNames];
  }, [muscles.data, muscleGroups.data]);
  const categoryNames = useMemo(
    () => (categories.data ?? []).map((c) => c.name),
    [categories.data],
  );

  const typesSet = useMemo(
    () => new Set<AssetType>(urlState.types),
    [urlState.types],
  );
  const hasTypeFilter = urlState.types.length > 0;
  const showExerciseGroup = !hasTypeFilter || typesSet.has("exercise");

  // ── Query ─────────────────────────────────────────────────────────────
  const apiParams = useMemo(
    () => userProfileStateToApiParams(urlState, perPage),
    [urlState, perPage],
  );

  const libraryFetcher = useCallback(
    ({ signal }: { signal?: AbortSignal }) =>
      getUserLibrary(username, apiParams, { signal }).then(
        (res) => res.data as PaginatedResponse<LibraryItem>,
      ),
    [username, apiParams],
  );

  const libraryQuery = useQuery({
    queryKey: ["user-profile-library", username, apiParams],
    queryFn: libraryFetcher,
    staleTime: STALE_TIMES.library,
    placeholderData: keepPreviousData,
    enabled: profileQuery.isSuccess,
  });

  const items = libraryQuery.data?.data ?? [];
  const meta = libraryQuery.data;
  const totalPages = meta?.last_page ?? 1;
  const total = meta?.total ?? 0;

  // Guard: snap to page 1 if the server's last_page shrinks below
  // the current page (e.g. filter change drops the result set).
  useEffect(() => {
    if (!meta) return;
    if (urlState.page > meta.last_page && meta.last_page >= 1) {
      const handle = setTimeout(
        () => mutate({ page: 1 }, { resetPage: false }),
        0,
      );
      return () => clearTimeout(handle);
    }
  }, [meta, urlState.page, mutate]);

  // ── Handlers ──────────────────────────────────────────────────────────
  const handlePageChange = (page: number) => {
    mutate({ page }, { resetPage: false });
  };
  const handlePerPageChange = (next: number) => {
    setStickyPerPage(next);
    mutate({ perPage: next, page: 1 });
  };
  const handleSearchChange = (value: string) => {
    setSearchInput(value);
  };
  const toggleType = (type: AssetType) => {
    const nextTypes = typesSet.has(type)
      ? urlState.types.filter((t) => t !== type)
      : [...urlState.types, type];
    mutate({ types: nextTypes });
  };
  const setVisibility = (value: string) => {
    mutate({
      visibility: value === "" ? null : (value as UserProfileVisibility),
    });
  };
  const setSort = (value: UserProfileSort) => {
    mutate({ sort: value });
  };
  const setScope = (value: UserProfileScope) => {
    mutate({ scope: value });
  };
  const setIsForked = (value: "any" | "forked" | "originals") => {
    const next =
      value === "forked" ? true : value === "originals" ? false : null;
    mutate({ isForked: next });
  };
  const setCreatedAfter = (value: string) => {
    mutate({ createdAfter: value.length === 0 ? null : value });
  };
  const setCreatedBefore = (value: string) => {
    mutate({ createdBefore: value.length === 0 ? null : value });
  };
  const setExerciseMuscles = (value: string[]) => {
    mutate({ exerciseMuscles: value });
  };
  const setExerciseCategories = (value: string[]) => {
    mutate({ exerciseCategories: value });
  };

  // ── Render: 404 / loading / profile content ──────────────────────────
  if (profileQuery.isError) {
    const status =
      axios.isAxiosError(profileQuery.error) &&
      profileQuery.error.response?.status === 404
        ? 404
        : 500;
    return (
      <section className="user-profile-page">
        <EmptyState
          icon={<UserX size={32} aria-hidden="true" />}
          title={status === 404 ? "User not found" : "Couldn't load profile"}
          message={
            status === 404
              ? `No user with the username "${username}".`
              : "Something went wrong while loading this profile. Please try again."
          }
          action={{ label: "Back to feed", href: "/feed" }}
        />
      </section>
    );
  }

  if (profileQuery.isLoading || !profile) {
    return (
      <section className="user-profile-page">
        <div className="user-profile-loading" role="status" aria-busy="true">
          Loading profile...
        </div>
      </section>
    );
  }

  const followerCount = profile.follower_count;
  const followingCount = profile.following_count;
  const isFollowing = profile.is_following === true;

  const panelActiveCount = computeActiveFilterCount(urlState);
  const filtered = hasAnyFilterExceptScope(urlState);
  const pagination = (
    <Pagination
      currentPage={urlState.page}
      totalPages={totalPages}
      perPage={perPage}
      onPageChange={handlePageChange}
      onPerPageChange={handlePerPageChange}
      disabled={libraryQuery.isFetching}
    />
  );

  return (
    <section className="user-profile-page">
      <PageHeader
        title={`@${profile.username}`}
        description={
          profile.bio && profile.bio.trim().length > 0
            ? undefined
            : "No bio yet."
        }
        actions={
          isOwnProfile ? (
            <Link
              href="/settings/profile"
              className="btn-ghost"
              aria-label="Edit your profile"
            >
              <Pencil size={14} aria-hidden="true" />
              Edit Profile
            </Link>
          ) : canFollow ? (
            <button
              type="button"
              className={isFollowing ? "btn-ghost" : "btn-primary"}
              onClick={onToggleFollow}
              disabled={followMutation.isPending}
              aria-pressed={isFollowing}
            >
              {isFollowing ? (
                <>
                  <UserMinus size={14} aria-hidden="true" />
                  {followMutation.isPending ? "Updating..." : "Unfollow"}
                </>
              ) : (
                <>
                  <UserPlus size={14} aria-hidden="true" />
                  {followMutation.isPending ? "Updating..." : "Follow"}
                </>
              )}
            </button>
          ) : null
        }
      />

      {profile.bio && profile.bio.trim().length > 0 ? (
        <p className="user-profile-bio">{profile.bio}</p>
      ) : null}

      <div className="user-profile-stats" role="list">
        <Link
          href={`/users/${profile.username}/followers`}
          className="user-profile-stat"
          role="listitem"
        >
          <span className="user-profile-stat-value">{followerCount}</span>
          <span className="user-profile-stat-label">
            {followerCount === 1 ? "Follower" : "Followers"}
          </span>
        </Link>
        <Link
          href={`/users/${profile.username}/following`}
          className="user-profile-stat"
          role="listitem"
        >
          <span className="user-profile-stat-value">{followingCount}</span>
          <span className="user-profile-stat-label">Following</span>
        </Link>
      </div>

      <div className="library-layout">
        <UnifiedFilterPanel<
          UserProfileScope,
          AssetType,
          string,
          UserProfileSort
        >
          ariaLabel="Profile filters"
          activeFilterCount={panelActiveCount}
          search={{
            value: searchInput,
            onChange: handleSearchChange,
            placeholder: `Search @${profile.username}…`,
            ariaLabel: "Search profile",
          }}
          types={{
            value: typesSet,
            options: ASSET_TYPES,
            labels: TYPE_LABELS,
            onToggle: toggleType,
            ariaLabel: "Asset types",
          }}
          sort={{
            value: urlState.sort,
            options: SORT_OPTIONS,
            onChange: setSort,
            ariaLabel: "Sort",
          }}
          isForked={{
            value:
              urlState.isForked === true
                ? "forked"
                : urlState.isForked === false
                  ? "originals"
                  : "any",
            onChange: setIsForked,
            ariaLabel: "Forked",
          }}
          createdAfter={{
            value: urlState.createdAfter ?? "",
            onChange: setCreatedAfter,
            ariaLabel: "Created after",
          }}
          createdBefore={{
            value: urlState.createdBefore ?? "",
            onChange: setCreatedBefore,
            ariaLabel: "Created before",
          }}
          isLibrary={
            isOwnProfile
              ? {
                  value: urlState.scope,
                  onChange: setScope,
                  ariaLabel: "Library scope",
                }
              : undefined
          }
          visibility={
            isOwnProfile
              ? {
                  value: urlState.visibility ?? "",
                  options: VISIBILITY_OPTIONS,
                  onChange: setVisibility,
                  ariaLabel: "Visibility",
                }
              : undefined
          }
          exerciseMuscles={
            showExerciseGroup
              ? {
                  value: urlState.exerciseMuscles,
                  options: muscleNames,
                  onChange: setExerciseMuscles,
                  tooltip: "Only applied to exercise results",
                }
              : undefined
          }
          exerciseCategories={
            showExerciseGroup
              ? {
                  value: urlState.exerciseCategories,
                  options: categoryNames,
                  onChange: setExerciseCategories,
                  tooltip: "Only applied to exercise results",
                }
              : undefined
          }
        />

        <div className="library-results">
          {libraryQuery.isError ? (
            <div className="library-error" role="alert">
              Couldn&apos;t load @{profile.username}&apos;s assets. Please try
              again.
            </div>
          ) : null}

          {total > 0 ? pagination : null}

          {libraryQuery.isLoading ? (
            <div className="library-loading" role="status" aria-busy="true">
              Loading...
            </div>
          ) : items.length === 0 ? (
            <EmptyState
              icon={
                filtered ? (
                  <Search size={32} aria-hidden="true" />
                ) : (
                  <Dumbbell size={32} aria-hidden="true" />
                )
              }
              title={
                filtered
                  ? "No repos match your filters"
                  : isOwnProfile
                    ? "You haven't published any repos yet"
                    : `@${profile.username} hasn't published any repos yet`
              }
              message={
                filtered
                  ? "Try adjusting your search or clearing filters."
                  : isOwnProfile
                    ? "Create an exercise, bundle, workout, or program to start building your library."
                    : "Check back later."
              }
            />
          ) : (
            <ul className="repo-row-list">
              {items.map((item) => {
                const data = item.data;
                const kind = USER_PROFILE_TYPE_TO_KIND[item.type];
                const isOwner =
                  viewerId !== null && data.creator.id === viewerId;
                const flags: { label: string; variant?: "fork" }[] = [];
                if (data.is_forked) {
                  flags.push({ label: "Forked", variant: "fork" });
                }
                return (
                  <RepoRow
                    key={`${item.type}:${data.id}`}
                    type={kind}
                    href={repoUrl(kind, data.creator.username, data.slug)}
                    name={data.name}
                    description={data.description}
                    creatorUsername={data.creator.username}
                    visibility={data.visibility}
                    starsCount={data.stars_count}
                    forksCount={data.forks_count ?? 0}
                    roleLabel={isOwner ? "Owner" : undefined}
                    flags={flags}
                    updatedAt={data.updated_at}
                  />
                );
              })}
            </ul>
          )}

          {total > 0 ? pagination : null}
        </div>
      </div>
    </section>
  );
}
