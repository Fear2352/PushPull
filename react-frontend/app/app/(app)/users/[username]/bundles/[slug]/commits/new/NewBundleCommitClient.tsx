"use client";

import { Suspense, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import axios from "axios";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { GitCommit, RotateCcw, Trash2 } from "lucide-react";
import { PageHeader } from "@/components/ui/PageHeader";
import { BackLink } from "@/components/ui/BackLink";
import {
  BundleExercisePicker,
  pickerToInput,
  type PickerItem,
} from "@/components/bundles/BundleExercisePicker";
import {
  BundleCommitDiff,
  computeBundleDiff,
} from "@/components/vcs/BundleCommitDiff";
import { CommitMetadataDialog } from "@/components/vcs/CommitMetadataDialog";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { DraftIndicator } from "@/components/workspace/DraftIndicator";
import {
  createBundleCommit,
  getBundle,
  getBundleCommit,
} from "@/lib/api/bundles";
import { newIdempotencyKey } from "@/lib/api/apiConfig";
import { useAuth } from "@/lib/context/AuthContext";
import { useLocalDraft } from "@/lib/hooks/useLocalDraft";
import { useRepoAccessRole } from "@/lib/hooks/useRepoAccessRole";
import { DraftType } from "@/lib/idb/types";
import { STALE_TIMES } from "@/lib/queryClient";
import { repoUrl } from "@/lib/urls/repoUrls";
import type {
  ApiError,
  ExerciseBundleCommit,
  ValidationErrors,
} from "@/lib/types";

/**
 * New-commit editor for an exercise bundle.
 *
 * URL contract:
 *   /users/{username}/bundles/{slug}/commits/new[?parent={commitId}]
 *
 * If `?parent=` is absent, the parent commit defaults to the bundle's
 * `latest_commit`. The parent commit's exercise list is hydrated into
 * the picker on first load, with `parentUuids` populated so existing
 * items carry their UUID through the next commit (identity preserved).
 *
 * IDB draft lifecycle (architecture doc -> IndexedDB Local Persistence):
 *   - Key:   `commit-edit:bundles:{bundleId}`
 *   - Type:  DraftType.CommitEdit
 *   - Data:  { parentCommitId, items: PickerItem[] }
 *   - Saves: debounced 500ms on every picker change
 *   - Restores: on mount if a draft exists for this bundle
 *   - Clears: on successful commit POST
 *   - Discard: explicit button that clears the draft and re-hydrates
 *     from the parent commit
 *
 * IDB key stays integer-based (bundleId from the resolved API response)
 * per the rework plan rule "IDB keys stay integer-id-based".
 */

interface BundleCommitEditorState {
  parentCommitId: number;
  items: SerializablePickerItem[];
}

interface SerializablePickerItem {
  uuid: string | null;
  exercise_id: number;
  exercise_snapshot: {
    id: number;
    name: string;
    slug: string;
    description: string | null;
    creator: { id: number; username: string };
    visibility_type_id: number;
    visibility: string;
    is_forked: boolean;
    forked_origin_id: number | null;
    is_library: boolean;
    muscles: never[];
    stars_count: number;
    is_starred: boolean;
    created_at: string;
    updated_at: string;
  };
}

export default function NewBundleCommitClient({
  username,
  slug,
}: {
  username: string;
  slug: string;
}) {
  return (
    <Suspense fallback={<LoadingShell />}>
      <NewBundleCommitClientInner username={username} slug={slug} />
    </Suspense>
  );
}

function LoadingShell() {
  return (
    <section className="app-page commit-editor-page">
      <div className="library-loading" role="status" aria-busy="true">
        Loading editor...
      </div>
    </section>
  );
}

function NewBundleCommitClientInner({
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

  // -- Parent commit discovery --
  const parentParam = searchParams.get("parent");
  const parentFromUrl = parentParam ? Number(parentParam) : null;

  const bundleQuery = useQuery({
    queryKey: ["bundle", username, slug],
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
  const bundleId = bundle?.id ?? null;

  const effectiveParentId =
    parentFromUrl ?? bundle?.latest_commit?.id ?? null;

  const parentCommitQuery = useQuery({
    queryKey: ["bundle", username, slug, "commit", effectiveParentId],
    queryFn: () =>
      getBundleCommit(username, slug, effectiveParentId as number).then(
        (res) => res.data.data
      ),
    enabled:
      effectiveParentId !== null &&
      bundle?.latest_commit?.id !== effectiveParentId,
    staleTime: STALE_TIMES.commits,
    retry: (failureCount, error) => {
      if (axios.isAxiosError(error) && error.response?.status === 404) {
        return false;
      }
      return failureCount < 1;
    },
  });

  const parentCommit: ExerciseBundleCommit | null =
    (parentCommitQuery.data as ExerciseBundleCommit | undefined) ??
    bundle?.latest_commit ??
    null;

  // -- Editor state --
  const [picked, setPicked] = useState<PickerItem[]>([]);
  const [hydrated, setHydrated] = useState(false);
  const [restoredFromDraft, setRestoredFromDraft] = useState(false);
  const [showDiff, setShowDiff] = useState(false);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<ValidationErrors>({});
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  // MT-169: confirm-on-cancel-when-dirty (see NewWorkoutCommitClient).
  const [confirmCancel, setConfirmCancel] = useState(false);

  // -- IDB draft hook --
  // Key stays integer-based: `commit-edit:bundles:{bundleId}`
  const draftKey = bundleId !== null ? `commit-edit:bundles:${bundleId}` : "";
  const draft = useLocalDraft<BundleCommitEditorState>({
    key: draftKey,
    type: DraftType.CommitEdit,
    repoType: "bundles",
    repoId: bundleId ?? 0,
    ownerUsername: username,
    repoSlug: slug,
    repoName: bundle?.name,
    parentCommitHash: parentCommit?.hash,
  });

  // Hydration sentinel (React 19 pattern).
  if (!hydrated && parentCommit && draft.isLoaded && bundleId !== null) {
    if (draft.draft && draft.draft.data) {
      const payload = draft.draft.data as BundleCommitEditorState;
      setPicked(
        payload.items.map((item) => ({
          uuid: item.uuid,
          exercise: item.exercise_snapshot as PickerItem["exercise"],
        }))
      );
      setRestoredFromDraft(true);
    } else {
      setPicked(
        parentCommit.exercises.map((slot) => ({
          uuid: slot.uuid,
          exercise: slot.exercise,
        }))
      );
    }
    setHydrated(true);
  }

  const parentUuids = useMemo(() => {
    const s = new Set<string>();
    if (parentCommit) {
      for (const slot of parentCommit.exercises) s.add(slot.uuid);
    }
    return s;
  }, [parentCommit]);

  // -- Compute diff --
  const diffSections = useMemo(() => {
    if (!parentCommit) return null;
    return computeBundleDiff(
      parentCommit.exercises,
      picked.map((item) => ({ uuid: item.uuid, exercise: item.exercise }))
    );
  }, [parentCommit, picked]);

  const hasChanges = !!diffSections && (
    diffSections.added.length > 0 || diffSections.removed.length > 0
  );

  // -- Picker onChange: auto-save to IDB --
  const handlePickerChange = (next: PickerItem[]) => {
    setPicked(next);
    if (!parentCommit || !hydrated) return;
    const payload: BundleCommitEditorState = {
      parentCommitId: parentCommit.id,
      items: next.map((item) => ({
        uuid: item.uuid,
        exercise_id: item.exercise.id,
        exercise_snapshot: {
          id: item.exercise.id,
          name: item.exercise.name,
          slug: item.exercise.slug,
          description: item.exercise.description,
          creator: item.exercise.creator,
          visibility_type_id: item.exercise.visibility_type_id,
          visibility: item.exercise.visibility,
          is_forked: item.exercise.is_forked,
          forked_origin_id: item.exercise.forked_origin_id,
          is_library: item.exercise.is_library,
          muscles: [] as never[],
          stars_count: item.exercise.stars_count,
          is_starred: item.exercise.is_starred ?? false,
          created_at: item.exercise.created_at,
          updated_at: item.exercise.updated_at,
        },
      })),
    };
    draft.saveDraft(payload);
  };

  // -- Discard draft --
  const handleDiscardDraft = async () => {
    await draft.clearDraft();
    if (parentCommit) {
      setPicked(
        parentCommit.exercises.map((slot) => ({
          uuid: slot.uuid,
          exercise: slot.exercise,
        }))
      );
    }
    setRestoredFromDraft(false);
    setConfirmDiscard(false);
    toast.success("Draft discarded");
  };

  // MT-169: Cancel-with-discard.
  const handleCancelDiscard = async () => {
    await draft.clearDraft();
    setConfirmCancel(false);
    router.push(repoUrl("bundles", username, slug));
  };

  // -- Commit mutation --
  const mutation = useMutation({
    mutationFn: async (vars: {
      commitName: string;
      commitMessage: string;
      idempotencyKey: string;
    }): Promise<ExerciseBundleCommit> => {
      if (!parentCommit) throw new Error("Parent commit not loaded");
      const res = await createBundleCommit(
        username,
        slug,
        {
          name: vars.commitName,
          message: vars.commitMessage,
          parent_commit_id: parentCommit.id,
          exercises: pickerToInput(picked),
        },
        vars.idempotencyKey
      );
      return res.data.data;
    },
    onSuccess: async (newCommit) => {
      await draft.clearDraft();
      queryClient.invalidateQueries({
        queryKey: ["bundle", username, slug],
      });
      queryClient.invalidateQueries({
        queryKey: ["bundle", username, slug, "commits"],
      });
      queryClient.invalidateQueries({ queryKey: ["bundles", "library"] });
      setDialogOpen(false);
      toast.success("Commit created");
      router.push(
        `${repoUrl("bundles", username, slug)}?commit=${newCommit.id}`
      );
    },
    onError: (error: unknown) => {
      if (axios.isAxiosError(error)) {
        const status = error.response?.status;
        const data = error.response?.data as ApiError | undefined;
        if (status === 422 && data?.errors) {
          setFieldErrors(data.errors);
        }
      }
    },
  });

  // -- Access control --
  const access = useRepoAccessRole(
    user?.id ?? null,
    bundle?.creator.id ?? null,
  );
  const canCommit = access.canCommit;

  const canSubmit =
    picked.length >= 1 &&
    hasChanges &&
    !mutation.isPending &&
    canCommit;

  // -- Handlers --
  const handleOpenDialog = () => {
    if (!canSubmit) return;
    setFieldErrors({});
    setDialogOpen(true);
  };

  const handleConfirmCommit = (commitName: string, commitMessage: string) => {
    if (mutation.isPending) return;
    mutation.mutate({
      commitName: commitName || "New commit",
      commitMessage,
      idempotencyKey: newIdempotencyKey(),
    });
  };

  // -- Loading / error states --
  if (bundleQuery.isLoading) {
    return <LoadingShell />;
  }

  if (bundleQuery.isError) {
    const status = axios.isAxiosError(bundleQuery.error)
      ? bundleQuery.error.response?.status
      : undefined;
    if (status === 404) {
      return (
        <section className="app-page commit-editor-page">
          <BackLink href="/library/bundles" label="bundles" />
          <PageHeader title="Not found" />
          <div className="library-error" role="alert">
            This bundle doesn&apos;t exist or you don&apos;t have access to it.
          </div>
        </section>
      );
    }
    return (
      <section className="app-page commit-editor-page">
        <div className="library-error" role="alert">
          Couldn&apos;t load this bundle. Please try again.
        </div>
      </section>
    );
  }

  if (!bundle) return null;

  if (!canCommit) {
    return (
      <section className="app-page commit-editor-page">
        <BackLink
          href={repoUrl("bundles", username, slug)}
          label="bundle"
        />
        <PageHeader title="New commit" />
        <div className="library-error" role="alert">
          You don&apos;t have permission to create commits on this bundle.
        </div>
      </section>
    );
  }

  if (!parentCommit) {
    return (
      <section className="app-page commit-editor-page">
        <div className="library-loading" role="status">
          Loading parent commit...
        </div>
      </section>
    );
  }

  const draftParentMismatch =
    restoredFromDraft &&
    draft.draft?.data !== undefined &&
    (draft.draft.data as BundleCommitEditorState).parentCommitId !==
      parentCommit.id;

  return (
    <section className="app-page commit-editor-page">
      <BackLink
        href={repoUrl("bundles", username, slug)}
        label={bundle.name}
      />
      <PageHeader
        title={`New commit for ${bundle.name}`}
        description="Edit the exercise list below, preview the diff against the parent commit, and commit your changes."
      />

      {/* Parent commit info */}
      <div className="commit-editor-parent">
        <span className="commit-editor-parent-label">Parent commit</span>
        <span className="repo-commit-hash">
          {parentCommit.hash.slice(0, 7)}
        </span>
        <span className="commit-editor-parent-name">{parentCommit.name}</span>
      </div>

      {/* Restored-from-draft banner */}
      {restoredFromDraft ? (
        <div
          className={`commit-editor-draft-banner${
            draftParentMismatch ? " is-mismatch" : ""
          }`}
          role="status"
        >
          <RotateCcw size={14} aria-hidden="true" />
          <span className="commit-editor-draft-text">
            {draftParentMismatch
              ? "Restored a draft that was started from a different parent commit. Consider discarding and starting fresh."
              : "Restored an in-progress draft from your device."}
          </span>
          <button
            type="button"
            className="btn-ghost"
            onClick={() => setConfirmDiscard(true)}
            disabled={mutation.isPending}
          >
            Discard draft
          </button>
        </div>
      ) : null}

      {/* Picker */}
      <div className="commit-editor-section">
        <header className="commit-editor-section-header">
          <h2 className="commit-editor-section-title">Exercises</h2>
          <DraftIndicator lastSavedAt={draft.lastSavedAt} />
        </header>
        <BundleExercisePicker
          value={picked}
          onChange={handlePickerChange}
          parentUuids={parentUuids}
          disabled={mutation.isPending}
        />
      </div>

      {/* Diff preview */}
      <div className="commit-editor-section">
        <header className="commit-editor-section-header">
          <h2 className="commit-editor-section-title">Diff preview</h2>
          <button
            type="button"
            className="btn-ghost"
            onClick={() => setShowDiff((v) => !v)}
          >
            {showDiff ? "Hide diff" : "Show diff"}
          </button>
        </header>
        {showDiff && diffSections ? (
          <BundleCommitDiff sections={diffSections} />
        ) : (
          <p className="repo-detail-note">
            {hasChanges
              ? "Click 'Show diff' to preview the added / removed exercises vs. the parent commit."
              : "No changes vs. the parent commit yet."}
          </p>
        )}
      </div>

      {/* Actions */}
      <div className="commit-editor-actions">
        <Link
          href={repoUrl("bundles", username, slug)}
          className="btn-ghost"
          onClick={(e) => {
            // MT-169: confirm before discarding unsaved changes.
            if (draft.draft || hasChanges) {
              e.preventDefault();
              setConfirmCancel(true);
            }
          }}
        >
          Cancel
        </Link>
        <button
          type="button"
          className="btn-ghost"
          onClick={() => setConfirmDiscard(true)}
          disabled={!draft.draft && !hasChanges}
          title="Clear your local draft without leaving this page."
        >
          <Trash2 size={14} aria-hidden="true" /> Discard draft
        </button>
        <button
          type="button"
          className="btn-primary"
          onClick={handleOpenDialog}
          disabled={!canSubmit}
          title={
            !canCommit
              ? "You don't have permission to commit on this bundle."
              : picked.length < 1
              ? "Add at least one exercise before committing."
              : !hasChanges
              ? "No changes vs. the parent commit."
              : undefined
          }
        >
          <GitCommit size={14} aria-hidden="true" />
          {mutation.isPending ? "Committing..." : "Commit"}
        </button>
      </div>

      {/* Commit metadata dialog */}
      <CommitMetadataDialog
        isOpen={dialogOpen}
        title="New commit"
        description="Name and message for this commit."
        submitLabel="Commit"
        submittingLabel="Committing..."
        defaultName=""
        defaultMessage=""
        isSubmitting={mutation.isPending}
        fieldErrors={fieldErrors}
        onConfirm={handleConfirmCommit}
        onCancel={() => {
          if (mutation.isPending) return;
          setDialogOpen(false);
        }}
      />

      {/* Discard confirm dialog */}
      {confirmDiscard ? (
        <ConfirmDialog
          title="Discard draft?"
          message="This will delete your local draft and re-load the exercise list from the parent commit. You can always edit the exercises again."
          confirmLabel="Discard"
          cancelLabel="Keep editing"
          variant="danger"
          onConfirm={handleDiscardDraft}
          onCancel={() => setConfirmDiscard(false)}
        />
      ) : null}

      {/* Cancel-with-unsaved-changes confirm (MT-169) */}
      {confirmCancel ? (
        <ConfirmDialog
          title="Discard your changes?"
          message="Your unsaved work will be lost."
          confirmLabel="Discard"
          cancelLabel="Keep editing"
          variant="danger"
          onConfirm={handleCancelDiscard}
          onCancel={() => setConfirmCancel(false)}
        />
      ) : null}
    </section>
  );
}
