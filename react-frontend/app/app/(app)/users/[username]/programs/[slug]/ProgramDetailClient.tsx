"use client";

import { Suspense, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import axios, { AxiosError } from "axios";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import {
  CalendarDays,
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
import { ActivateProgramDialog } from "@/components/active-programs/ActivateProgramDialog";
import { RepoTabs, type RepoTabKey } from "@/components/vcs/RepoTabs";
import { ProgramGraphTab } from "@/components/programs/ProgramGraphTab";
import { ProgramCommitContent } from "@/components/programs/ProgramCommitContent";
import {
  deleteProgram,
  forkProgram,
  getProgram,
  getProgramCommit,
  getProgramCommits,
} from "@/lib/api/programs";
import { createActiveProgram } from "@/lib/api/activePrograms";
import { downloadProgramExport } from "@/lib/api/exports";
import { extractErrorMessage, newIdempotencyKey } from "@/lib/api/apiConfig";
import { useAuth } from "@/lib/context/AuthContext";
import { useRepoDraftCount } from "@/lib/hooks/useRepoDraftCount";
import { useRepoAccessRole } from "@/lib/hooks/useRepoAccessRole";
import { useUpdateAssetMetadata } from "@/lib/hooks/useUpdateAssetMetadata";
import { STALE_TIMES } from "@/lib/queryClient";
import { repoUrl, repoEditUrl, repoNewCommitUrl } from "@/lib/urls/repoUrls";
import type {
  ApiError,
  CreateActiveProgramPayload,
  Program,
  ProgramCommit,
  ValidationErrors,
} from "@/lib/types";

export default function ProgramDetailClient({
  username,
  slug,
}: {
  username: string;
  slug: string;
}) {
  return (
    <Suspense fallback={<LoadingShell />}>
      <ProgramDetailClientInner username={username} slug={slug} />
    </Suspense>
  );
}

function LoadingShell() {
  return (
    <section className="app-page repo-detail">
      <div className="library-loading" role="status" aria-busy="true">
        Loading program...
      </div>
    </section>
  );
}

function ProgramDetailClientInner({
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
  const [forkDialogOpen, setForkDialogOpen] = useState(false);
  const [forkFieldError, setForkFieldError] = useState<string | undefined>();
  // Phase 49 (MT-136): host the activate dialog from the program detail
  // page itself so the user can activate without navigating to
  // /active-programs and re-picking the program. The dialog is pre-
  // seeded at step 2 (`commit`) via `initialProgram` below.
  const [activateOpen, setActivateOpen] = useState(false);
  const [activateErrors, setActivateErrors] = useState<ValidationErrors>();
  const [activateFormError, setActivateFormError] = useState<string | undefined>();

  const programQueryKey = ["program", username, slug] as const;
  const programQuery = useQuery({
    queryKey: programQueryKey,
    queryFn: () => getProgram(username, slug).then((res) => res.data.data),
    staleTime: STALE_TIMES.library,
    retry: (failureCount, error) => {
      if (axios.isAxiosError(error) && error.response?.status === 404) {
        return false;
      }
      return failureCount < 1;
    },
  });

  const program = programQuery.data;
  const programId = program?.id ?? null;
  const repoDraftCount = useRepoDraftCount("programs", programId ?? 0);

  const commitsQuery = useQuery({
    queryKey: [
      "program",
      username,
      slug,
      "commits",
      { page: 1, per_page: 20 },
    ],
    queryFn: () =>
      getProgramCommits(username, slug, { page: 1, per_page: 20 }).then(
        (res) => res.data.data
      ),
    enabled: programQuery.isSuccess,
    staleTime: STALE_TIMES.commits,
  });

  const effectiveCommitRef: string | number | null =
    commitRefParam ?? program?.latest_commit?.hash ?? null;
  const isTipCommit =
    commitRefParam == null ||
    commitRefParam === program?.latest_commit?.hash ||
    (program?.latest_commit?.id != null &&
      commitRefParam === String(program.latest_commit.id));

  const commitQuery = useQuery({
    queryKey: ["program", username, slug, "commit", effectiveCommitRef],
    queryFn: () =>
      getProgramCommit(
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
  // MT-166: this redirect runs as a side effect (router.replace + setState
  // → triggers re-render of routing internals); must live in useEffect, not
  // the render body. Otherwise creating a new commit triggers a "Cannot
  // update a component while rendering a different component" overlay
  // because the redirect fires mid-render.
  const fetchedProgramCommitHash = (
    commitQuery.data as { hash?: string } | undefined
  )?.hash;
  const programTipHash = program?.latest_commit?.hash;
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
      (commitRefParam === String(program?.latest_commit?.id ?? -1) &&
        programTipHash) ||
      fetchedProgramCommitHash;
    if (!targetHash) return;
    setLastRedirectedRef(commitRefParam);
    const next = new URLSearchParams(searchParams.toString());
    next.set("commit", targetHash);
    const qs = next.toString();
    router.replace(qs ? `?${qs}` : "?");
  }, [
    commitRefParam,
    fetchedProgramCommitHash,
    programTipHash,
    lastRedirectedRef,
    program?.latest_commit?.id,
    searchParams,
    router,
  ]);

  // -- Mutations --
  const forkMutation = useMutation({
    mutationFn: (vars: { idempotencyKey: string; name?: string }) =>
      forkProgram(
        username,
        slug,
        vars.name ? { name: vars.name } : undefined,
        vars.idempotencyKey
      ).then((res) => res.data.data),
    onSuccess: (forked: Program) => {
      queryClient.invalidateQueries({ queryKey: ["programs", "library"] });
      toast.success("Program forked");
      setForkDialogOpen(false);
      setForkFieldError(undefined);
      router.push(repoUrl("programs", forked.creator.username, forked.slug));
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
    mutationFn: () => deleteProgram(username, slug),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["programs", "library"] });
      queryClient.removeQueries({ queryKey: programQueryKey });
      toast.success("Program deleted");
      router.push("/library?types=program");
    },
    onError: (error: unknown) => {
      if (axios.isAxiosError(error)) {
        const status = error.response?.status;
        if (status === 409) {
          const data = error.response?.data as ApiError | undefined;
          if (!data?.message) {
            toast.error(
              "Cannot delete a program that is currently active. Deactivate it first."
            );
          }
        }
      }
      setConfirmDelete(false);
    },
  });

  const activateMutation = useMutation({
    mutationFn: (vars: {
      data: CreateActiveProgramPayload;
      idempotencyKey: string;
    }) => createActiveProgram(vars.data, vars.idempotencyKey),
    onSuccess: () => {
      toast.success("Program activated.");
      setActivateOpen(false);
      setActivateErrors(undefined);
      setActivateFormError(undefined);
      queryClient.invalidateQueries({ queryKey: ["active-programs"] });
    },
    onError: (error) => {
      // 422 surfaces field errors inline in the dialog; non-422 (e.g.
      // 5xx fallout from an as-yet-unrenumbered corrupt-merge program
      // commit, vcs_engine_fixes.md Phase D.3) surfaces an inline
      // formError so the dialog stays open with a recovery prompt.
      if (error instanceof AxiosError && error.response?.status === 422) {
        setActivateErrors(error.response.data?.errors ?? {});
        setActivateFormError(undefined);
        return;
      }
      setActivateErrors(undefined);
      setActivateFormError(
        "Couldn't activate this program. Try again, or pick a different version.",
      );
    },
  });

  // Phase 51 — Show / Hide in library (MT-164). Shared mutation hook.
  const metadataMutation = useUpdateAssetMetadata();

  // -- Derived state --
  const access = useRepoAccessRole(
    user?.id ?? null,
    program?.creator.id ?? null,
  );
  const isOwner = access.isOwner;
  const canFork = access.canFork;
  const canShare =
    !!program &&
    (program.visibility === "public" || program.visibility === "unlisted");
  const shareUrl =
    typeof window !== "undefined" && program
      ? `${window.location.origin}${repoUrl("programs", username, slug)}`
      : "";

  const renderedCommit: ProgramCommit | null =
    (commitQuery.data as ProgramCommit | undefined) ??
    program?.latest_commit ??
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

  const handleExport = async () => {
    if (exporting) return;
    if (!program) return;
    setExporting(true);
    try {
      await downloadProgramExport(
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

  // -- Loading / error --
  if (programQuery.isLoading) {
    return <LoadingShell />;
  }

  if (programQuery.isError) {
    const status = axios.isAxiosError(programQuery.error)
      ? programQuery.error.response?.status
      : undefined;
    if (status === 404) {
      return (
        <section className="app-page repo-detail">
          <BackLink href="/library?types=program" label="library" />
          <PageHeader title="Not found" />
          <div className="library-error" role="alert">
            This program doesn&apos;t exist or you don&apos;t have access to it.
          </div>
        </section>
      );
    }
    return (
      <section className="app-page repo-detail">
        <div className="library-error" role="alert">
          Couldn&apos;t load this program. Please try again.
        </div>
      </section>
    );
  }

  if (!program) return null;

  return (
    <section
      className="app-page repo-detail"
      data-frame={activeTab === "graph" ? "wide" : undefined}
    >
      <RepoSlugHeader
        backHref="/library?types=program"
        backLabel="library"
        icon={<CalendarDays size={20} aria-hidden="true" />}
        name={program.name}
        username={program.creator.username}
        visibility={program.visibility}
        isForked={program.is_forked}
        forkedOrigin={
          program.is_forked && program.forked_origin
            ? {
                url: repoUrl(
                  "programs",
                  program.forked_origin.creator.username,
                  program.forked_origin.slug
                ),
                creatorUsername: program.forked_origin.creator.username,
                name: program.forked_origin.name,
              }
            : null
        }
        description={program.description}
        primaryActions={
          <>
            {user ? (
              <button
                type="button"
                className="btn-primary"
                onClick={() => {
                  setActivateErrors(undefined);
                  setActivateFormError(undefined);
                  setActivateOpen(true);
                }}
                data-testid="program-activate"
              >
                <Play size={14} aria-hidden="true" />
                Activate Program
              </button>
            ) : null}
            {user ? (
              <StarButton
                assetType="program"
                ownerUsername={username}
                assetSlug={slug}
                isStarred={program.is_starred ?? false}
                starsCount={program.stars_count}
                queryKey={programQueryKey}
                size="md"
              />
            ) : null}
            {canShare ? (
              <ShareButton url={shareUrl} visibility={program.visibility} />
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
                      href: repoEditUrl("programs", username, slug),
                    },
                  ]
                : []),
              ...(isOwner
                ? [
                    {
                      key: "library-toggle",
                      label: program.is_library
                        ? metadataMutation.isPending
                          ? "Hiding..."
                          : "Hide from library"
                        : metadataMutation.isPending
                          ? "Showing..."
                          : "Show in library",
                      icon: program.is_library ? (
                        <EyeOff size={14} aria-hidden="true" />
                      ) : (
                        <Eye size={14} aria-hidden="true" />
                      ),
                      onClick: () => {
                        if (metadataMutation.isPending) return;
                        const nextIsLibrary = !program.is_library;
                        metadataMutation.mutate({
                          type: "program",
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
                htmlFor="program-commit-selector"
                className="repo-commit-label"
              >
                Commit:
              </label>
              {(() => {
                const { options, renderItem } = commitSelectorAdapter(
                  commitsQuery.data ?? [],
                  program.latest_commit?.id ?? null,
                );
                return (
                  <Select
                    id="program-commit-selector"
                    className="repo-commit-select"
                    aria-label="Program commit"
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
                  href={`${repoNewCommitUrl("programs", username, slug)}${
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
        description={program.description}
        starsCount={program.stars_count}
        forksCount={program.forks_count}
      />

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
            <ProgramCommitContent commit={renderedCommit} />
          ) : (
            <p className="repo-detail-note">No commit loaded.</p>
          )}
        </div>
      ) : null}

      {/* Graph tab */}
      {activeTab === "graph" && programId !== null ? (
        <div
          className="repo-tab-panel"
          id="repo-tab-panel-graph"
          role="tabpanel"
          aria-labelledby="repo-tab-graph"
        >
          <ProgramGraphTab
            ownerUsername={username}
            programSlug={slug}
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
          title="Delete program?"
          message="This cannot be undone. The program and all of its commits will be removed. Programs that are currently active cannot be deleted."
          confirmLabel={deleteMutation.isPending ? "Deleting..." : "Delete"}
          confirmDisabled={deleteMutation.isPending}
          variant="danger"
          onConfirm={handleDelete}
          onCancel={() => setConfirmDelete(false)}
        />
      ) : null}

      {/* Fork name dialog */}
      <ForkNameDialog
        isOpen={forkDialogOpen}
        originName={program.name}
        originKind="programs"
        onCancel={() => {
          if (forkMutation.isPending) return;
          setForkDialogOpen(false);
          setForkFieldError(undefined);
        }}
        onConfirm={handleForkWithName}
        fieldError={forkFieldError}
        isSubmitting={forkMutation.isPending}
      />

      {/* Activate dialog (Phase 49 / MT-136) — pre-seeded at step 2. */}
      <ActivateProgramDialog
        isOpen={activateOpen}
        isSubmitting={activateMutation.isPending}
        fieldErrors={activateErrors}
        formError={activateFormError}
        initialProgram={program}
        onCancel={() => {
          if (activateMutation.isPending) return;
          setActivateOpen(false);
          setActivateErrors(undefined);
          setActivateFormError(undefined);
        }}
        onConfirm={(payload) => {
          if (activateMutation.isPending) return;
          setActivateErrors(undefined);
          setActivateFormError(undefined);
          activateMutation.mutate({
            data: payload,
            idempotencyKey: newIdempotencyKey(),
          });
        }}
      />

    </section>
  );
}
