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
import { BlockBuilder } from "@/components/workouts/BlockBuilder";
import {
  blockPickerToInput,
  collectBlockUuids,
  validateBlocks,
  workoutBlocksToPicker,
  type BlockChildItem,
  type BlockPickerItem,
} from "@/components/workouts/blockTree";
import { CommitMetadataDialog } from "@/components/vcs/CommitMetadataDialog";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { DraftIndicator } from "@/components/workspace/DraftIndicator";
import {
  createWorkoutCommit,
  getWorkout,
  getWorkoutCommit,
} from "@/lib/api/workouts";
import { newIdempotencyKey } from "@/lib/api/apiConfig";
import { useAuth } from "@/lib/context/AuthContext";
import { useLocalDraft } from "@/lib/hooks/useLocalDraft";
import { useRepoAccessRole } from "@/lib/hooks/useRepoAccessRole";
import { DraftType } from "@/lib/idb/types";
import { STALE_TIMES } from "@/lib/queryClient";
import { repoUrl } from "@/lib/urls/repoUrls";
import type {
  ApiError,
  Exercise,
  WorkoutCommit,
  ValidationErrors,
} from "@/lib/types";

/**
 * New-commit editor for a workout.
 *
 * URL contract:
 *   /users/{username}/workouts/{slug}/commits/new[?parent={commitId}]
 *
 * IDB draft key stays integer-based: `commit-edit-v2:workouts:{workoutId}`
 * per the rework plan rule "IDB keys stay integer-id-based".
 */

interface WorkoutCommitEditorState {
  parentCommitId: number;
  blocks: SerializableBlockItem[];
}

interface SerializableBlockItem {
  kind: "block";
  uuid: string | null;
  block_type_id: number;
  sets: number;
  rest_after_round_seconds: number;
  items: SerializableBlockChildItem[];
}

type SerializableBlockChildItem =
  | SerializableBlockExerciseItem
  | SerializableBlockItem;

interface SerializableBlockExerciseItem {
  kind: "exercise";
  uuid: string | null;
  exercise_id: number;
  target_rep_range_min: number;
  target_rep_range_max: number;
  exercise_snapshot: ExerciseSnapshot;
}

interface ExerciseSnapshot {
  id: number;
  name: string;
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
}

export default function NewWorkoutCommitClient({
  username,
  slug,
}: {
  username: string;
  slug: string;
}) {
  return (
    <Suspense fallback={<LoadingShell />}>
      <NewWorkoutCommitClientInner username={username} slug={slug} />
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

function NewWorkoutCommitClientInner({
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

  const workoutQuery = useQuery({
    queryKey: ["workout", username, slug],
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

  const effectiveParentId =
    parentFromUrl ?? workout?.latest_commit?.id ?? null;

  const parentCommitQuery = useQuery({
    queryKey: ["workout", username, slug, "commit", effectiveParentId],
    queryFn: () =>
      getWorkoutCommit(username, slug, effectiveParentId as number).then(
        (res) => res.data.data
      ),
    enabled:
      effectiveParentId !== null &&
      workout?.latest_commit?.id !== effectiveParentId,
    staleTime: STALE_TIMES.commits,
    retry: (failureCount, error) => {
      if (axios.isAxiosError(error) && error.response?.status === 404) {
        return false;
      }
      return failureCount < 1;
    },
  });

  const parentCommit: WorkoutCommit | null =
    (parentCommitQuery.data as WorkoutCommit | undefined) ??
    workout?.latest_commit ??
    null;

  // -- Editor state --
  const [blocks, setBlocks] = useState<BlockPickerItem[]>([]);
  const [hydrated, setHydrated] = useState(false);
  const [restoredFromDraft, setRestoredFromDraft] = useState(false);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<ValidationErrors>({});
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  // MT-169: confirm-on-cancel-when-dirty. Without this, Cancel just navigates
  // and leaves the IDB draft intact — it surfaces in /workspace as a "ghost"
  // edit the user thought they discarded.
  const [confirmCancel, setConfirmCancel] = useState(false);

  // -- IDB draft hook --
  const draftKey =
    workoutId !== null ? `commit-edit-v2:workouts:${workoutId}` : "";
  const draft = useLocalDraft<WorkoutCommitEditorState>({
    key: draftKey,
    type: DraftType.CommitEdit,
    repoType: "workouts",
    repoId: workoutId ?? 0,
    ownerUsername: username,
    repoSlug: slug,
    repoName: workout?.name,
    parentCommitHash: parentCommit?.hash,
  });

  // Hydration sentinel
  if (!hydrated && parentCommit && draft.isLoaded && workoutId !== null) {
    if (draft.draft && draft.draft.data) {
      const payload = draft.draft.data as WorkoutCommitEditorState;
      setBlocks(deserializeBlocks(payload.blocks));
      setRestoredFromDraft(true);
    } else {
      setBlocks(workoutBlocksToPicker(parentCommit.blocks));
    }
    setHydrated(true);
  }

  const parentUuids = useMemo(() => {
    if (!parentCommit) return new Set<string>();
    return collectBlockUuids(parentCommit.blocks);
  }, [parentCommit]);

  // -- Builder onChange: auto-save to IDB --
  const handleBuilderChange = (next: BlockPickerItem[]) => {
    setBlocks(next);
    if (!parentCommit || !hydrated) return;
    const payload: WorkoutCommitEditorState = {
      parentCommitId: parentCommit.id,
      blocks: serializeBlocks(next),
    };
    draft.saveDraft(payload);
  };

  // -- Discard draft --
  const handleDiscardDraft = async () => {
    await draft.clearDraft();
    if (parentCommit) {
      setBlocks(workoutBlocksToPicker(parentCommit.blocks));
    }
    setRestoredFromDraft(false);
    setConfirmDiscard(false);
    toast.success("Draft discarded");
  };

  // MT-169: Cancel-with-discard — clear the IDB draft and navigate back to
  // the repo detail page. Used when the user clicks Cancel while there are
  // unsaved changes.
  const handleCancelDiscard = async () => {
    await draft.clearDraft();
    setConfirmCancel(false);
    router.push(repoUrl("workouts", username, slug));
  };

  // -- Commit mutation --
  const mutation = useMutation({
    mutationFn: async (vars: {
      commitName: string;
      commitMessage: string;
      idempotencyKey: string;
    }): Promise<WorkoutCommit> => {
      if (!parentCommit) throw new Error("Parent commit not loaded");
      const res = await createWorkoutCommit(
        username,
        slug,
        {
          name: vars.commitName,
          message: vars.commitMessage,
          parent_commit_id: parentCommit.id,
          blocks: blockPickerToInput(blocks),
        },
        vars.idempotencyKey
      );
      return res.data.data;
    },
    onSuccess: async (newCommit) => {
      await draft.clearDraft();
      queryClient.invalidateQueries({
        queryKey: ["workout", username, slug],
      });
      queryClient.invalidateQueries({
        queryKey: ["workout", username, slug, "commits"],
      });
      queryClient.invalidateQueries({ queryKey: ["workouts", "library"] });
      setDialogOpen(false);
      toast.success("Commit created");
      router.push(
        `${repoUrl("workouts", username, slug)}?commit=${newCommit.id}`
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

  // -- Access --
  const access = useRepoAccessRole(
    user?.id ?? null,
    workout?.creator.id ?? null,
  );
  const canCommit = access.canCommit;

  const hasChanges = useMemo(() => {
    if (!parentCommit) return false;
    const parentSerialised = JSON.stringify(
      serializeBlocks(workoutBlocksToPicker(parentCommit.blocks))
    );
    const currentSerialised = JSON.stringify(serializeBlocks(blocks));
    return parentSerialised !== currentSerialised;
  }, [parentCommit, blocks]);

  const localValidation = validateBlocks(blocks);
  const isContentValid = blocks.length >= 1 && localValidation === null;
  const canSubmit =
    isContentValid && hasChanges && !mutation.isPending && canCommit;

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
  if (workoutQuery.isLoading) {
    return <LoadingShell />;
  }

  if (workoutQuery.isError) {
    const status = axios.isAxiosError(workoutQuery.error)
      ? workoutQuery.error.response?.status
      : undefined;
    if (status === 404) {
      return (
        <section className="app-page commit-editor-page">
          <BackLink href="/library/workouts" label="workouts" />
          <PageHeader title="Not found" />
          <div className="library-error" role="alert">
            This workout doesn&apos;t exist or you don&apos;t have access to it.
          </div>
        </section>
      );
    }
    return (
      <section className="app-page commit-editor-page">
        <div className="library-error" role="alert">
          Couldn&apos;t load this workout. Please try again.
        </div>
      </section>
    );
  }

  if (!workout) return null;

  if (!canCommit) {
    return (
      <section className="app-page commit-editor-page">
        <BackLink
          href={repoUrl("workouts", username, slug)}
          label="workout"
        />
        <PageHeader title="New commit" />
        <div className="library-error" role="alert">
          You don&apos;t have permission to create commits on this workout.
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
    (draft.draft.data as WorkoutCommitEditorState).parentCommitId !==
      parentCommit.id;

  return (
    <section className="app-page commit-editor-page">
      <BackLink
        href={repoUrl("workouts", username, slug)}
        label={workout.name}
      />
      <PageHeader
        title={`New commit for ${workout.name}`}
        description="Edit the workout's blocks below and commit your changes."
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

      {/* Block builder */}
      <div className="commit-editor-section">
        <header className="commit-editor-section-header">
          <h2 className="commit-editor-section-title">Blocks</h2>
          <DraftIndicator lastSavedAt={draft.lastSavedAt} />
        </header>
        <BlockBuilder
          value={blocks}
          onChange={handleBuilderChange}
          parentUuids={parentUuids}
          disabled={mutation.isPending}
        />
        {localValidation && blocks.length > 0 ? (
          <p className="field-error" role="alert">
            {localValidation}
          </p>
        ) : null}
      </div>

      {/* Actions */}
      <div className="commit-editor-actions">
        <Link
          href={repoUrl("workouts", username, slug)}
          className="btn-ghost"
          onClick={(e) => {
            // MT-169: when the draft has unsaved work, intercept and confirm
            // before discarding. Without this, Cancel leaves the draft in
            // IDB and it shows up under /workspace.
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
              ? "You don't have permission to commit on this workout."
              : !isContentValid
              ? "Add at least one block with at least one exercise."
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
          message="This will delete your local draft and re-load the blocks from the parent commit. You can always edit them again."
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

// -- Hydration helpers --

function serializeBlocks(blocks: BlockPickerItem[]): SerializableBlockItem[] {
  return blocks.map((b) => serializeBlock(b));
}

function serializeBlock(b: BlockPickerItem): SerializableBlockItem {
  return {
    kind: "block",
    uuid: b.uuid,
    block_type_id: b.block_type_id,
    sets: b.sets,
    rest_after_round_seconds: b.rest_after_round_seconds,
    items: b.items.map((it) => {
      if (it.kind === "exercise") {
        return {
          kind: "exercise",
          uuid: it.uuid,
          exercise_id: it.exercise.id,
          target_rep_range_min: it.target_rep_range_min,
          target_rep_range_max: it.target_rep_range_max,
          exercise_snapshot: snapshotExercise(it.exercise),
        };
      }
      return serializeBlock(it);
    }),
  };
}

function deserializeBlocks(
  blocks: SerializableBlockItem[]
): BlockPickerItem[] {
  return blocks.map((b) => deserializeBlock(b));
}

function deserializeBlock(b: SerializableBlockItem): BlockPickerItem {
  return {
    kind: "block",
    uuid: b.uuid,
    block_type_id: b.block_type_id,
    sets: b.sets,
    rest_after_round_seconds: b.rest_after_round_seconds,
    items: b.items.map<BlockChildItem>((it) => {
      if (it.kind === "exercise") {
        return {
          kind: "exercise",
          uuid: it.uuid,
          exercise: it.exercise_snapshot as unknown as Exercise,
          target_rep_range_min: it.target_rep_range_min,
          target_rep_range_max: it.target_rep_range_max,
        };
      }
      return deserializeBlock(it);
    }),
  };
}

function snapshotExercise(exercise: Exercise): ExerciseSnapshot {
  return {
    id: exercise.id,
    name: exercise.name,
    description: exercise.description,
    creator: exercise.creator,
    visibility_type_id: exercise.visibility_type_id,
    visibility: exercise.visibility,
    is_forked: exercise.is_forked,
    forked_origin_id: exercise.forked_origin_id,
    is_library: exercise.is_library,
    muscles: [] as never[],
    stars_count: exercise.stars_count,
    is_starred: exercise.is_starred ?? false,
    created_at: exercise.created_at,
    updated_at: exercise.updated_at,
  };
}
