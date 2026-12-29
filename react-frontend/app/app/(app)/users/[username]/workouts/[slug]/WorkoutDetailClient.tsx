"use client";

import { Suspense, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import axios from "axios";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import {
  ClipboardList,
  Download,
  Edit,
  Eye,
  EyeOff,
  GitBranch,
  GitFork,
  Network,
  Play,
  Trash2,
} from "lucide-react";
import { PageHeader } from "@/components/ui/PageHeader";
import { BackLink } from "@/components/ui/BackLink";
import { StarButton } from "@/components/assets/StarButton";
import { ShareButton } from "@/components/assets/ShareButton";
import { RepoSlugHeader } from "@/components/vcs/RepoSlugHeader";
import { RepoAboutCard } from "@/components/vcs/RepoAboutCard";
import { OverflowMenu } from "@/components/vcs/OverflowMenu";
import { commitSelectorAdapter } from "@/components/vcs/formatCommitOption";
import { Select } from "@/components/ui/select";
import { ForkNameDialog } from "@/components/assets/ForkNameDialog";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { RepoTabs, type RepoTabKey } from "@/components/vcs/RepoTabs";
import { WorkoutGraphTab } from "@/components/workouts/WorkoutGraphTab";
import { WorkoutCommitContent } from "@/components/workouts/WorkoutCommitContent";
import {
  deleteWorkout,
  forkWorkout,
  getWorkout,
  getWorkoutCommit,
  getWorkoutCommits,
} from "@/lib/api/workouts";
import { downloadWorkoutExport } from "@/lib/api/exports";
import { extractErrorMessage, newIdempotencyKey } from "@/lib/api/apiConfig";
import { useAuth } from "@/lib/context/AuthContext";
import { useRepoDraftCount } from "@/lib/hooks/useRepoDraftCount";
import { useRepoAccessRole } from "@/lib/hooks/useRepoAccessRole";
import { useUpdateAssetMetadata } from "@/lib/hooks/useUpdateAssetMetadata";
import { STALE_TIMES } from "@/lib/queryClient";
import { repoUrl, repoEditUrl, repoNewCommitUrl } from "@/lib/urls/repoUrls";
import type { ApiError, Workout, WorkoutCommit } from "@/lib/types";

export default function WorkoutDetailClient({
  username,
  slug,
}: {
  username: string;
  slug: string;
}) {
  return (
    <Suspense fallback={<LoadingShell />}>
      <WorkoutDetailClientInner username={username} slug={slug} />
    </Suspense>
  );
}

function LoadingShell() {
  return (
    <section className="app-page repo-detail">
      <div className="library-loading" role="status" aria-busy="true">
        Loading workout...
      </div>
    </section>
  );
}

function WorkoutDetailClientInner({
  username,
  slug,
}: {
  username: string;
  slug: string;
}) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const { user } = useAuth();
  const searchParams = useSearchParams();

  const tabParam = searchParams.get("tab");
  const activeTab: RepoTabKey = tabParam === "graph" ? "graph" : "content";
  const commitRefParam = searchParams.get("commit");

  const [confirmDelete, setConfirmDelete] = useState(false);
  const [exporting, setExporting] = useState(false);

  // -- Fork dialog state --
  const [forkDialogOpen, setForkDialogOpen] = useState(false);
  const [forkFieldError, setForkFieldError] = useState<string | undefined>();

  // -- Workout query --
  const workoutQueryKey = ["workout", username, slug] as const;
  const workoutQuery = useQuery({
    queryKey: workoutQueryKey,
    queryFn: () => getWorkout(username, slug).then((res) => res.data.data),
    staleTime: STALE_TIMES.library,
    retry: (failureCount, error) => {
      if (axios.isAxiosError(error) && error.response?.status === 404) {
        return false;
      }
      return failureCount < 1;
    },
  });

  const workout = workoutQuery.data;
  const workoutId = workout?.id ?? null;
  const repoDraftCount = useRepoDraftCount("workouts", workoutId ?? 0);

  // -- Commits list --
  const commitsQuery = useQuery({
    queryKey: ["workout", username, slug, "commits", { page: 1, per_page: 20 }],
    queryFn: () =>
      getWorkoutCommits(username, slug, { page: 1, per_page: 20 }).then(
        (res) => res.data.data
      ),
    enabled: workoutQuery.isSuccess,
    staleTime: STALE_TIMES.commits,
  });

  // -- Selected commit content --
  // `commitRef` accepts either numeric id (legacy) or 64-hex hash (MT-67).
  const effectiveCommitRef: string | number | null =
    commitRefParam ?? workout?.latest_commit?.hash ?? null;
  const isTipCommit =
    commitRefParam == null ||
    commitRefParam === workout?.latest_commit?.hash ||
    (workout?.latest_commit?.id != null &&
      commitRefParam === String(workout.latest_commit.id));

  const commitQuery = useQuery({
    queryKey: ["workout", username, slug, "commit", effectiveCommitRef],
    queryFn: () =>
      getWorkoutCommit(
        username,
        slug,
        effectiveCommitRef as string | number
      ).then((res) => res.data.data),
    enabled: effectiveCommitRef !== null && !isTipCommit,
    staleTime: STALE_TIMES.commits,
    retry: (failureCount, error) => {
      if (axios.isAxiosError(error) && error.response?.status === 404) {
        return false;
      }
      return failureCount < 1;
    },
  });

  // One-release back-compat: rewrite legacy ?commit=<numeric> → hash.
  // MT-166: see ProgramDetailClient — must run as a side effect, not in
  // the render body, otherwise commit-save flows hit a "Cannot update a
  // component while rendering a different component" overlay.
  const fetchedWorkoutCommitHash = (
    commitQuery.data as { hash?: string } | undefined
  )?.hash;
  const workoutTipHash = workout?.latest_commit?.hash;
  const [lastRedirectedRef, setLastRedirectedRef] = useState<string | null>(
    null
  );
  useEffect(() => {
    if (
      commitRefParam == null ||
      !/^\d+$/.test(commitRefParam) ||
      commitRefParam === lastRedirectedRef
    ) {
      return;
    }
    const targetHash =
      (commitRefParam === String(workout?.latest_commit?.id ?? -1) &&
        workoutTipHash) ||
      fetchedWorkoutCommitHash;
    if (!targetHash) return;
    setLastRedirectedRef(commitRefParam);
    const next = new URLSearchParams(searchParams.toString());
    next.set("commit", targetHash);
    const qs = next.toString();
    router.replace(qs ? `?${qs}` : "?");
  }, [
    commitRefParam,
    fetchedWorkoutCommitHash,
    workoutTipHash,
    lastRedirectedRef,
    workout?.latest_commit?.id,
    searchParams,
    router,
  ]);

  // -- Mutations --
  const forkMutation = useMutation({
    mutationFn: (vars: { idempotencyKey: string; name?: string }) =>
      forkWorkout(
        username,
        slug,
        vars.name ? { name: vars.name } : undefined,
        vars.idempotencyKey
      ).then((res) => res.data.data),
    onSuccess: (forked: Workout) => {
      queryClient.invalidateQueries({ queryKey: ["workouts", "library"] });
      toast.success("Workout forked");
      setForkDialogOpen(false);
      setForkFieldError(undefined);
      router.push(repoUrl("workouts", forked.creator.username, forked.slug));
    },
    onError: (error: unknown) => {
      if (axios.isAxiosError(error) && error.response?.status === 422) {
        const data = error.response.data as ApiError | undefined;
        const nameError = data?.errors?.name?.[0];
        if (nameError) {
          setForkFieldError(nameError);
          setForkDialogOpen(true);
          return;
        }
      }
    },
  });

  const deleteMutation = useMutation({
    mutationFn: () => deleteWorkout(username, slug),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["workouts", "library"] });
      queryClient.removeQueries({ queryKey: workoutQueryKey });
      toast.success("Workout deleted");
      router.push("/library?types=workout");
    },
    onError: (error: unknown) => {
      if (axios.isAxiosError(error)) {
        const status = error.response?.status;
        if (status === 409) {
          const data = error.response?.data as ApiError | undefined;
          if (!data?.message) {
            toast.error(
              "Cannot delete a workout that is referenced by a program."
            );
          }
        }
      }
      setConfirmDelete(false);
    },
  });

  // Phase 51 — Show / Hide in library (MT-164). Single shared metadata
  // mutation hook handles every asset type.
  const metadataMutation = useUpdateAssetMetadata();

  // -- Derived state --
  const access = useRepoAccessRole(
    user?.id ?? null,
    workout?.creator.id ?? null,
  );
  const isOwner = access.isOwner;
  const canFork = access.canFork;
  const canShare =
    !!workout &&
    (workout.visibility === "public" || workout.visibility === "unlisted");
  const shareUrl =
    typeof window !== "undefined" && workout
      ? `${window.location.origin}${repoUrl("workouts", username, slug)}`
      : "";

  const renderedCommit: WorkoutCommit | null =
    (commitQuery.data as WorkoutCommit | undefined) ??
    workout?.latest_commit ??
    null;

  // -- Handlers --
  const handleFork = () => {
    if (forkMutation.isPending) return;
    setForkFieldError(undefined);
    forkMutation.mutate({ idempotencyKey: newIdempotencyKey() });
  };

  const handleForkWithName = (name: string) => {
    if (forkMutation.isPending) return;
    setForkFieldError(undefined);
    forkMutation.mutate({ idempotencyKey: newIdempotencyKey(), name });
  };

  const handleDelete = () => {
    if (deleteMutation.isPending) return;
    deleteMutation.mutate();
  };

  const handleStartLog = () => {
    if (!renderedCommit || !workoutId) return;
    const params = new URLSearchParams({
      workout_id: String(workoutId),
      workout_commit_id: String(renderedCommit.id),
      owner: username,
      slug,
    });
    router.push(`/log/new?${params.toString()}`);
  };

  const handleExport = async () => {
    if (exporting) return;
    if (!workout) return;
    setExporting(true);
    try {
      await downloadWorkoutExport(
        username,
        slug,
        renderedCommit?.id ?? undefined,
        renderedCommit?.hash ?? null
      );
      toast.success("Export downloaded");
    } catch (error) {
      toast.error(extractErrorMessage(error));
    } finally {
      setExporting(false);
    }
  };

  const setTab = (tab: RepoTabKey) => {
    const next = new URLSearchParams(searchParams.toString());
    if (tab === "graph") {
      next.set("tab", "graph");
    } else {
      next.delete("tab");
    }
    const qs = next.toString();
    router.replace(qs ? `?${qs}` : "?");
  };

  const setCommit = (commitHash: string | null) => {
    const next = new URLSearchParams(searchParams.toString());
    if (commitHash === null) {
      next.delete("commit");
    } else {
      next.set("commit", commitHash);
    }
    const qs = next.toString();
    router.replace(qs ? `?${qs}` : "?");
  };

  // -- Loading / error states --
  if (workoutQuery.isLoading) {
    return <LoadingShell />;
  }

  if (workoutQuery.isError) {
    const status = axios.isAxiosError(workoutQuery.error)
      ? workoutQuery.error.response?.status
      : undefined;
    if (status === 404) {
      return (
        <section className="app-page repo-detail">
          <BackLink href="/library?types=workout" label="library" />
          <PageHeader title="Not found" />
          <div className="library-error" role="alert">
            This workout doesn&apos;t exist or you don&apos;t have access to it.
          </div>
        </section>
      );
    }
    return (
      <section className="app-page repo-detail">
        <div className="library-error" role="alert">
          Couldn&apos;t load this workout. Please try again.
        </div>
      </section>
    );
  }

  if (!workout) return null;

  return (
    <section
      className="app-page repo-detail"
      data-frame={activeTab === "graph" ? "wide" : undefined}
    >
      {/* Header */}
      <RepoSlugHeader
        backHref="/library?types=workout"
        backLabel="library"
        icon={<ClipboardList size={20} aria-hidden="true" />}
        name={workout.name}
        username={workout.creator.username}
        visibility={workout.visibility}
        isForked={workout.is_forked}
        forkedOrigin={
          workout.is_forked && workout.forked_origin
            ? {
                url: repoUrl(
                  "workouts",
                  workout.forked_origin.creator.username,
                  workout.forked_origin.slug
                ),
                creatorUsername: workout.forked_origin.creator.username,
                name: workout.forked_origin.name,
              }
            : null
        }
        description={workout.description}
        primaryActions={
          <>
            <button
              type="button"
              className="btn-primary"
              onClick={handleStartLog}
              disabled={!renderedCommit}
              data-testid="workout-start-log"
            >
              <Play size={14} aria-hidden="true" />
              Start log
            </button>
            {user ? (
              <StarButton
                assetType="workout"
                ownerUsername={username}
                assetSlug={slug}
                isStarred={workout.is_starred ?? false}
                starsCount={workout.stars_count}
                queryKey={workoutQueryKey}
                size="md"
              />
            ) : null}
            {canShare ? (
              <ShareButton url={shareUrl} visibility={workout.visibility} />
            ) : null}
            {canFork ? (
              <button
                type="button"
                className="btn-ghost"
                onClick={handleFork}
                disabled={forkMutation.isPending}
              >
                <GitFork size={14} aria-hidden="true" />
                {forkMutation.isPending ? "Forking..." : "Fork"}
              </button>
            ) : null}
          </>
        }
        overflow={
          <OverflowMenu
            items={[
              {
                key: "export",
                label: exporting ? "Exporting..." : "Export",
                icon: <Download size={14} aria-hidden="true" />,
                onClick: () => {
                  void handleExport();
                },
                disabled: exporting,
              },
              ...(access.canEditDescription
                ? [
                    {
                      key: "edit",
                      label: "Edit",
                      icon: <Edit size={14} aria-hidden="true" />,
                      href: repoEditUrl("workouts", username, slug),
                    },
                  ]
                : []),
              ...(isOwner
                ? [
                    {
                      key: "library-toggle",
                      label: workout.is_library
                        ? metadataMutation.isPending
                          ? "Hiding..."
                          : "Hide from library"
                        : metadataMutation.isPending
                          ? "Showing..."
                          : "Show in library",
                      icon: workout.is_library ? (
                        <EyeOff size={14} aria-hidden="true" />
                      ) : (
                        <Eye size={14} aria-hidden="true" />
                      ),
                      onClick: () => {
                        if (metadataMutation.isPending) return;
                        const nextIsLibrary = !workout.is_library;
                        metadataMutation.mutate({
                          type: "workout",
                          username,
                          slug,
                          data: { is_library: nextIsLibrary },
                          successMessage: nextIsLibrary
                            ? "Asset added to your library"
                            : "Asset hidden from library",
                        });
                      },
                      disabled: metadataMutation.isPending,
                    },
                  ]
                : []),
              ...(isOwner
                ? [
                    {
                      key: "delete",
                      label: "Delete",
                      icon: <Trash2 size={14} aria-hidden="true" />,
                      onClick: () => setConfirmDelete(true),
                      disabled: deleteMutation.isPending,
                      variant: "danger" as const,
                    },
                  ]
                : []),
            ]}
          />
        }
        metaRow={
          activeTab === "content" ? (
            <div className="repo-commit-bar">
              <label
                htmlFor="workout-commit-selector"
                className="repo-commit-label"
              >
                Commit:
              </label>
              {(() => {
                const { options, renderItem } = commitSelectorAdapter(
                  commitsQuery.data ?? [],
                  workout.latest_commit?.id ?? null,
                );
                return (
                  <Select
                    id="workout-commit-selector"
                    className="repo-commit-select"
                    aria-label="Workout commit"
                    options={options}
                    value={renderedCommit?.hash ?? ""}
                    onValueChange={(v) => setCommit(v || null)}
                    disabled={commitsQuery.isLoading}
                    renderItem={renderItem}
                  />
                );
              })()}
              {isOwner ? (
                <Link
                  href={`${repoNewCommitUrl("workouts", username, slug)}${
                    renderedCommit ? `?parent=${renderedCommit.id}` : ""
                  }`}
                  className="btn-primary"
                  data-testid="new-commit-link"
                >
                  New Commit
                </Link>
              ) : null}
            </div>
          ) : null
        }
      />

      <RepoAboutCard
        description={workout.description}
        starsCount={workout.stars_count}
        forksCount={workout.forks_count}
      />

      {/* Tabs */}
      <RepoTabs
        activeTab={activeTab}
        onTabChange={setTab}
        tabs={[
          {
            key: "content",
            label: "Content",
            icon: <GitBranch size={14} />,
            badge: repoDraftCount,
          },
          { key: "graph", label: "Graph", icon: <Network size={14} /> },
        ]}
      />

      {/* Workspace cross-nav */}
      {repoDraftCount > 0 ? (
        <p className="repo-detail-drafts-link">
          <Link href="/workspace">
            {repoDraftCount} draft{repoDraftCount === 1 ? "" : "s"} in Workspace
            →
          </Link>
        </p>
      ) : null}

      {/* Content tab */}
      {activeTab === "content" ? (
        <div
          className="repo-tab-panel"
          id="repo-tab-panel-content"
          role="tabpanel"
          aria-labelledby="repo-tab-content"
        >
          {commitQuery.isLoading ? (
            <div className="library-loading" role="status" aria-busy="true">
              Loading commit...
            </div>
          ) : renderedCommit ? (
            <WorkoutCommitContent commit={renderedCommit} />
          ) : (
            <p className="repo-detail-note">No commit loaded.</p>
          )}
        </div>
      ) : null}

      {/* Graph tab */}
      {activeTab === "graph" && workoutId !== null ? (
        <div
          className="repo-tab-panel"
          id="repo-tab-panel-graph"
          role="tabpanel"
          aria-labelledby="repo-tab-graph"
        >
          <WorkoutGraphTab
            ownerUsername={username}
            workoutSlug={slug}
            onViewCommit={(commit) => {
              const next = new URLSearchParams(searchParams.toString());
              next.delete("tab");
              next.set("commit", commit.hash);
              const qs = next.toString();
              router.replace(qs ? `?${qs}` : "?");
            }}
          />
        </div>
      ) : null}

      {/* Delete confirm dialog */}
      {confirmDelete ? (
        <ConfirmDialog
          title="Delete workout?"
          message="This cannot be undone. The workout and all of its commits will be removed. Workouts that are referenced by an active program cannot be deleted."
          confirmLabel={deleteMutation.isPending ? "Deleting..." : "Delete"}
          confirmDisabled={deleteMutation.isPending}
          variant="danger"
          onConfirm={handleDelete}
          onCancel={() => setConfirmDelete(false)}
        />
      ) : null}

      {/* Fork name dialog (422 collision retry) */}
      <ForkNameDialog
        isOpen={forkDialogOpen}
        originName={workout.name}
        originKind="workouts"
        onCancel={() => {
          if (forkMutation.isPending) return;
          setForkDialogOpen(false);
          setForkFieldError(undefined);
        }}
        onConfirm={handleForkWithName}
        fieldError={forkFieldError}
        isSubmitting={forkMutation.isPending}
      />

    </section>
  );
}
