"use client";

import { Suspense, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import axios from "axios";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import {
  Download,
  Edit,
  Eye,
  EyeOff,
  GitFork,
  Layers,
  Network,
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
import { BundleGraphTab } from "@/components/bundles/BundleGraphTab";
import {
  deleteBundle,
  forkBundle,
  getBundle,
  getBundleCommit,
  getBundleCommits,
} from "@/lib/api/bundles";
import { downloadBundleExport } from "@/lib/api/exports";
import { extractErrorMessage, newIdempotencyKey } from "@/lib/api/apiConfig";
import { useAuth } from "@/lib/context/AuthContext";
import { useRepoDraftCount } from "@/lib/hooks/useRepoDraftCount";
import { useRepoAccessRole } from "@/lib/hooks/useRepoAccessRole";
import { useUpdateAssetMetadata } from "@/lib/hooks/useUpdateAssetMetadata";
import { STALE_TIMES } from "@/lib/queryClient";
import { repoUrl, repoEditUrl, repoNewCommitUrl } from "@/lib/urls/repoUrls";
import type {
  ApiError,
  ExerciseBundle,
  ExerciseBundleCommit,
  ValidationErrors,
} from "@/lib/types";
import { isDeletedExerciseStub } from "@/lib/types";

/**
 * Bundle repo detail page. Route: `/users/{username}/bundles/{slug}`.
 *
 * Access control (architecture doc → Access Control in the UI):
 *   - Owner:  edit, delete, star, share, graph all modes
 *   - Viewer: fork, star, share, graph view/compare
 *   - Unauth: view only, share (public/unlisted), graph view/compare
 *
 * Private bundles return 404 from the backend. The frontend shows a 404
 * card — never "access denied" — per the architecture doc.
 */

export default function BundleDetailClient({
  username,
  slug,
}: {
  username: string;
  slug: string;
}) {
  return (
    <Suspense fallback={<LoadingShell />}>
      <BundleDetailClientInner username={username} slug={slug} />
    </Suspense>
  );
}

function LoadingShell() {
  return (
    <section className="app-page repo-detail">
      <div className="library-loading" role="status" aria-busy="true">
        Loading bundle...
      </div>
    </section>
  );
}

function BundleDetailClientInner({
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

  // URL state: ?tab=content|graph, ?commit={hash}.
  // `?commit=<hash>` is the canonical form (MT-67). Legacy `?commit=<id>`
  // URLs still resolve via the backend route-model-binding but get
  // rewritten to the hash form once the commit loads (see effect below).
  const tabParam = searchParams.get("tab");
  const activeTab: RepoTabKey = tabParam === "graph" ? "graph" : "content";
  const commitRefParam = searchParams.get("commit");

  const [confirmDelete, setConfirmDelete] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [forkDialogOpen, setForkDialogOpen] = useState(false);
  const [forkFieldError, setForkFieldError] = useState<string | undefined>(
    undefined
  );

  // ── Bundle query ──────────────────────────────────────────────────
  const bundleQueryKey = ["bundle", username, slug] as const;
  const bundleQuery = useQuery({
    queryKey: bundleQueryKey,
    queryFn: () => getBundle(username, slug).then((res) => res.data.data),
    staleTime: STALE_TIMES.library,
    retry: (failureCount, error) => {
      if (axios.isAxiosError(error) && error.response?.status === 404) {
        return false;
      }
      return failureCount < 1;
    },
  });

  const bundle = bundleQuery.data;

  // IDB draft count — still keyed by integer id per the rework plan
  // (IDB keys stay integer-based). We don't have the id until the query
  // resolves, so the count is 0 until then.
  const repoDraftCount = useRepoDraftCount("bundles", bundle?.id ?? null);

  // ── Commits list (for the selector dropdown) ──────────────────────
  const commitsQuery = useQuery({
    queryKey: ["bundle", username, slug, "commits", { page: 1, per_page: 20 }],
    queryFn: () =>
      getBundleCommits(username, slug, { page: 1, per_page: 20 }).then(
        (res) => res.data.data
      ),
    enabled: bundleQuery.isSuccess,
    staleTime: STALE_TIMES.commits,
  });

  // ── Selected commit content ───────────────────────────────────────
  // `commitRef` may be a numeric id (legacy) or a 64-hex hash.
  const effectiveCommitRef: string | number | null =
    commitRefParam ?? bundle?.latest_commit?.hash ?? null;
  const isTipCommit =
    commitRefParam == null ||
    commitRefParam === bundle?.latest_commit?.hash ||
    (bundle?.latest_commit?.id != null &&
      commitRefParam === String(bundle.latest_commit.id));

  const commitQuery = useQuery({
    queryKey: ["bundle", username, slug, "commit", effectiveCommitRef],
    queryFn: () =>
      getBundleCommit(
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

  // One-release back-compat: if the URL uses the legacy numeric id,
  // rewrite it to the hash form so bookmarks + share links migrate on
  // first visit. Keeps the URL canonical for subsequent copies.
  // MT-166: see ProgramDetailClient — runs as a side effect, not in render.
  const fetchedCommitHash = (commitQuery.data as { hash?: string } | undefined)
    ?.hash;
  const tipHash = bundle?.latest_commit?.hash;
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
      (commitRefParam === String(bundle?.latest_commit?.id ?? -1) && tipHash) ||
      fetchedCommitHash;
    if (!targetHash) return;
    setLastRedirectedRef(commitRefParam);
    const next = new URLSearchParams(searchParams.toString());
    next.set("commit", targetHash);
    const qs = next.toString();
    router.replace(qs ? `?${qs}` : "?");
  }, [
    commitRefParam,
    fetchedCommitHash,
    tipHash,
    lastRedirectedRef,
    bundle?.latest_commit?.id,
    searchParams,
    router,
  ]);

  // ── Mutations ─────────────────────────────────────────────────────
  const forkMutation = useMutation({
    mutationFn: (vars: { name?: string; idempotencyKey: string }) =>
      forkBundle(
        username,
        slug,
        vars.name ? { name: vars.name } : undefined,
        vars.idempotencyKey
      ).then((res) => res.data.data),
    onSuccess: (forked: ExerciseBundle) => {
      queryClient.invalidateQueries({ queryKey: ["bundles", "library"] });
      setForkDialogOpen(false);
      setForkFieldError(undefined);
      toast.success("Bundle forked");
      router.push(repoUrl("bundles", forked.creator.username, forked.slug));
    },
    onError: (error: unknown) => {
      if (axios.isAxiosError(error)) {
        const status = error.response?.status;
        const data = error.response?.data as ApiError | undefined;
        if (status === 422 && data?.errors) {
          const errors = data.errors as ValidationErrors;
          if (errors.name?.[0]) {
            setForkFieldError(errors.name[0]);
            setForkDialogOpen(true);
          }
        }
      }
    },
  });

  const deleteMutation = useMutation({
    mutationFn: () => deleteBundle(username, slug),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["bundles", "library"] });
      queryClient.removeQueries({ queryKey: bundleQueryKey });
      toast.success("Bundle deleted");
      router.push("/library?types=bundle");
    },
    onError: (error: unknown) => {
      if (axios.isAxiosError(error)) {
        const status = error.response?.status;
        if (status === 409) {
          const data = error.response?.data as ApiError | undefined;
          if (!data?.message) {
            toast.error(
              "This bundle can't be deleted right now — it's referenced elsewhere."
            );
          }
        }
      }
      setConfirmDelete(false);
    },
  });

  // Phase 51 — Show / Hide in library (MT-164). Shared metadata mutation.
  const metadataMutation = useUpdateAssetMetadata();

  // ── Derived state ─────────────────────────────────────────────────
  const access = useRepoAccessRole(
    user?.id ?? null,
    bundle?.creator.id ?? null,
  );
  const isOwner = access.isOwner;
  const canFork = access.canFork;
  const canShare =
    !!bundle &&
    (bundle.visibility === "public" || bundle.visibility === "unlisted");
  const detailUrl = repoUrl("bundles", username, slug);
  const shareUrl =
    typeof window !== "undefined" && bundle
      ? `${window.location.origin}${detailUrl}`
      : "";

  const renderedCommit: ExerciseBundleCommit | null =
    (commitQuery.data as ExerciseBundleCommit | undefined) ??
    bundle?.latest_commit ??
    null;

  // ── Handlers ──────────────────────────────────────────────────────
  const handleFork = () => {
    if (forkMutation.isPending) return;
    setForkFieldError(undefined);
    forkMutation.mutate({ idempotencyKey: newIdempotencyKey() });
  };

  const handleForkDialogConfirm = (newName: string) => {
    if (forkMutation.isPending) return;
    setForkFieldError(undefined);
    forkMutation.mutate({
      name: newName,
      idempotencyKey: newIdempotencyKey(),
    });
  };

  const handleDelete = () => {
    if (deleteMutation.isPending) return;
    deleteMutation.mutate();
  };

  const handleExport = async () => {
    if (exporting) return;
    if (!bundle) return;
    setExporting(true);
    try {
      await downloadBundleExport(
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

  // ── Loading / error states ────────────────────────────────────────
  if (bundleQuery.isLoading) {
    return <LoadingShell />;
  }

  if (bundleQuery.isError) {
    const status = axios.isAxiosError(bundleQuery.error)
      ? bundleQuery.error.response?.status
      : undefined;
    if (status === 404) {
      return (
        <section className="app-page repo-detail">
          <BackLink href="/library?types=bundle" label="library" />
          <PageHeader title="Not found" />
          <div className="library-error" role="alert">
            This bundle doesn&apos;t exist or you don&apos;t have access to it.
          </div>
        </section>
      );
    }
    return (
      <section className="app-page repo-detail">
        <div className="library-error" role="alert">
          Couldn&apos;t load this bundle. Please try again.
        </div>
      </section>
    );
  }

  if (!bundle) return null;

  return (
    <section
      className="app-page repo-detail"
      data-frame={activeTab === "graph" ? "wide" : undefined}
    >
      {/* ── Header ───────────────────────────────────────────────── */}
      <RepoSlugHeader
        backHref="/library?types=bundle"
        backLabel="library"
        icon={<Layers size={20} aria-hidden="true" />}
        name={bundle.name}
        username={bundle.creator.username}
        visibility={bundle.visibility}
        isForked={bundle.is_forked}
        forkedOrigin={
          bundle.is_forked && bundle.forked_origin
            ? {
                url: repoUrl(
                  "bundles",
                  bundle.forked_origin.creator.username,
                  bundle.forked_origin.slug
                ),
                creatorUsername: bundle.forked_origin.creator.username,
                name: bundle.forked_origin.name,
              }
            : null
        }
        description={bundle.description}
        primaryActions={
          <>
            {user ? (
              <StarButton
                assetType="bundle"
                ownerUsername={bundle.creator.username}
                assetSlug={bundle.slug}
                isStarred={bundle.is_starred ?? false}
                starsCount={bundle.stars_count}
                queryKey={bundleQueryKey}
                size="md"
              />
            ) : null}
            {canShare ? (
              <ShareButton url={shareUrl} visibility={bundle.visibility} />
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
                      href: repoEditUrl("bundles", username, slug),
                    },
                  ]
                : []),
              ...(isOwner
                ? [
                    {
                      key: "library-toggle",
                      label: bundle.is_library
                        ? metadataMutation.isPending
                          ? "Hiding..."
                          : "Hide from library"
                        : metadataMutation.isPending
                          ? "Showing..."
                          : "Show in library",
                      icon: bundle.is_library ? (
                        <EyeOff size={14} aria-hidden="true" />
                      ) : (
                        <Eye size={14} aria-hidden="true" />
                      ),
                      onClick: () => {
                        if (metadataMutation.isPending) return;
                        const nextIsLibrary = !bundle.is_library;
                        metadataMutation.mutate({
                          type: "bundle",
                          username,
                          slug: bundle.slug,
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
              <label htmlFor="bundle-commit-selector" className="repo-commit-label">
                Commit:
              </label>
              {(() => {
                const { options, renderItem } = commitSelectorAdapter(
                  commitsQuery.data ?? [],
                  bundle.latest_commit?.id ?? null,
                );
                return (
                  <Select
                    id="bundle-commit-selector"
                    className="repo-commit-select"
                    aria-label="Bundle commit"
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
                  href={`${repoNewCommitUrl("bundles", username, slug)}${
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
        description={bundle.description}
        starsCount={bundle.stars_count}
        forksCount={bundle.forks_count}
      />

      <RepoTabs
        activeTab={activeTab}
        onTabChange={setTab}
        tabs={[
          {
            key: "content",
            label: "Content",
            icon: <Layers size={14} />,
            badge: repoDraftCount,
          },
          { key: "graph", label: "Graph", icon: <Network size={14} /> },
        ]}
      />

      {repoDraftCount > 0 ? (
        <p className="repo-detail-drafts-link">
          <Link href="/workspace">
            {repoDraftCount} draft{repoDraftCount === 1 ? "" : "s"} in Workspace
            →
          </Link>
        </p>
      ) : null}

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
            <BundleCommitContent commit={renderedCommit} />
          ) : (
            <p className="repo-detail-note">No commit loaded.</p>
          )}
        </div>
      ) : null}

      {activeTab === "graph" ? (
        <div
          className="repo-tab-panel"
          id="repo-tab-panel-graph"
          role="tabpanel"
          aria-labelledby="repo-tab-graph"
        >
          <BundleGraphTab
            ownerUsername={username}
            bundleSlug={slug}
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

      {confirmDelete ? (
        <ConfirmDialog
          title="Delete bundle?"
          message="This cannot be undone. The bundle and all of its commits will be removed."
          confirmLabel={deleteMutation.isPending ? "Deleting..." : "Delete"}
          confirmDisabled={deleteMutation.isPending}
          variant="danger"
          onConfirm={handleDelete}
          onCancel={() => setConfirmDelete(false)}
        />
      ) : null}

      <ForkNameDialog
        isOpen={forkDialogOpen}
        originName={bundle.name}
        originKind="bundles"
        isSubmitting={forkMutation.isPending}
        fieldError={forkFieldError}
        onConfirm={handleForkDialogConfirm}
        onCancel={() => {
          if (forkMutation.isPending) return;
          setForkDialogOpen(false);
          setForkFieldError(undefined);
        }}
      />
    </section>
  );
}

function BundleCommitContent({ commit }: { commit: ExerciseBundleCommit }) {
  if (!commit.exercises || commit.exercises.length === 0) {
    return (
      <p className="repo-detail-note">
        This commit has no exercises. (This shouldn&apos;t happen under Option 3
        — please report it if you see this.)
      </p>
    );
  }
  return (
    <div className="repo-commit-content">
      <div className="repo-commit-meta">
        <span className="repo-commit-hash">{commit.hash.slice(0, 7)}</span>
        <span className="repo-commit-name">{commit.name}</span>
        {commit.message ? (
          <p className="repo-commit-message">{commit.message}</p>
        ) : null}
      </div>
      <ol className="bundle-picker-list">
        {commit.exercises.map((slot, index) => {
          const deleted = isDeletedExerciseStub(slot.exercise);
          return (
            <li
              key={slot.uuid}
              className="bundle-picker-item"
              data-readonly="true"
              data-deleted={deleted ? "true" : undefined}
            >
              <span className="bundle-picker-order">{index + 1}</span>
              <div className="bundle-picker-item-body">
                <p className="bundle-picker-item-name">
                  {deleted ? (
                    <span
                      className="bundle-picker-deleted-label"
                      title="This exercise has been deleted."
                    >
                      [exercise deleted]
                    </span>
                  ) : (
                    <Link
                      href={repoUrl(
                        "exercises",
                        slot.exercise.creator.username,
                        slot.exercise.slug
                      )}
                    >
                      {slot.exercise.name}
                    </Link>
                  )}
                </p>
                {!deleted && slot.exercise.description ? (
                  <p className="bundle-picker-item-desc">
                    {slot.exercise.description}
                  </p>
                ) : null}
                {!deleted &&
                slot.exercise.muscles &&
                slot.exercise.muscles.length > 0 ? (
                  <div className="exercise-muscles-list">
                    {slot.exercise.muscles.map((m) => (
                      <span
                        key={`${m.muscle_id}-${m.category_id}`}
                        className="exercise-muscle-chip"
                      >
                        {m.muscle_name}
                        <span
                          className="exercise-muscle-chip-cat"
                          data-cat={m.category_name.toLowerCase()}
                        >
                          {m.category_name}
                        </span>
                      </span>
                    ))}
                  </div>
                ) : null}
              </div>
            </li>
          );
        })}
      </ol>
    </div>
  );
}
