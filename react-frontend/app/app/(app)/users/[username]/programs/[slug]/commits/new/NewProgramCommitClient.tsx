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
import { ProgramDayBuilder } from "@/components/programs/ProgramDayBuilder";
import {
  collectDayUuids,
  commitDaysToPickerItems,
  dayPickerToInput,
  validateDays,
  type ProgramDayItemPickerItem,
  type ProgramDayPickerItem,
} from "@/components/programs/dayTree";
import { CommitMetadataDialog } from "@/components/vcs/CommitMetadataDialog";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { DraftIndicator } from "@/components/workspace/DraftIndicator";
import {
  createProgramCommit,
  getProgram,
  getProgramCommit,
} from "@/lib/api/programs";
import { newIdempotencyKey } from "@/lib/api/apiConfig";
import { useAuth } from "@/lib/context/AuthContext";
import { useLocalDraft } from "@/lib/hooks/useLocalDraft";
import { useRepoAccessRole } from "@/lib/hooks/useRepoAccessRole";
import { DraftType } from "@/lib/idb/types";
import { STALE_TIMES } from "@/lib/queryClient";
import { repoUrl } from "@/lib/urls/repoUrls";
import type {
  ApiError,
  ProgramCommit,
  ValidationErrors,
  WorkoutModifierPayload,
} from "@/lib/types";

/**
 * New-commit editor for a program.
 *
 * URL contract:
 *   /users/{username}/programs/{slug}/commits/new[?parent={commitId}]
 *
 * IDB draft key stays integer-based: `commit-edit:programs:{programId}`
 */

interface ProgramCommitEditorState {
  parentCommitId: number;
  days: SerializableDayItem[];
}

interface SerializableDayItem {
  uuid: string | null;
  isRestDay: boolean;
  items: SerializableDayPickItem[];
}

interface SerializableDayPickItem {
  uuid: string | null;
  workoutCommitId: number;
  workoutCommitSnapshot: {
    commitId: number;
    commitName: string;
    commitHash: string;
    workoutId: number;
    workoutName: string;
    /** Added in repo slug rework. Optional for backward compat with old IDB drafts. */
    ownerUsername?: string;
    /** Added in repo slug rework. Optional for backward compat with old IDB drafts. */
    workoutSlug?: string;
  };
  modifiers: WorkoutModifierPayload | null;
}

export default function NewProgramCommitClient({
  username,
  slug,
}: {
  username: string;
  slug: string;
}) {
  return (
    <Suspense fallback={<LoadingShell />}>
      <NewProgramCommitClientInner username={username} slug={slug} />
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

function NewProgramCommitClientInner({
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

  const parentParam = searchParams.get("parent");
  const parentFromUrl = parentParam ? Number(parentParam) : null;

  const programQuery = useQuery({
    queryKey: ["program", username, slug],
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

  const effectiveParentId =
    parentFromUrl ?? program?.latest_commit?.id ?? null;

  const parentCommitQuery = useQuery({
    queryKey: ["program", username, slug, "commit", effectiveParentId],
    queryFn: () =>
      getProgramCommit(username, slug, effectiveParentId as number).then(
        (res) => res.data.data
      ),
    enabled:
      effectiveParentId !== null &&
      program?.latest_commit?.id !== effectiveParentId,
    staleTime: STALE_TIMES.commits,
    retry: (failureCount, error) => {
      if (axios.isAxiosError(error) && error.response?.status === 404) {
        return false;
      }
      return failureCount < 1;
    },
  });

  const parentCommit: ProgramCommit | null =
    (parentCommitQuery.data as ProgramCommit | undefined) ??
    program?.latest_commit ??
    null;

  // -- Editor state --
  const [days, setDays] = useState<ProgramDayPickerItem[]>([]);
  const [hydrated, setHydrated] = useState(false);
  const [restoredFromDraft, setRestoredFromDraft] = useState(false);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<ValidationErrors>({});
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  // MT-169: confirm-on-cancel-when-dirty (see NewWorkoutCommitClient).
  const [confirmCancel, setConfirmCancel] = useState(false);

  // -- IDB draft --
  const draftKey =
    programId !== null ? `commit-edit:programs:${programId}` : "";
  const draft = useLocalDraft<ProgramCommitEditorState>({
    key: draftKey,
    type: DraftType.CommitEdit,
    repoType: "programs",
    repoId: programId ?? 0,
    ownerUsername: username,
    repoSlug: slug,
    repoName: program?.name,
    parentCommitHash: parentCommit?.hash,
  });

  // Hydration sentinel
  if (!hydrated && parentCommit && draft.isLoaded && programId !== null) {
    if (draft.draft && draft.draft.data) {
      const payload = draft.draft.data as ProgramCommitEditorState;
      setDays(deserializeDays(payload.days));
      setRestoredFromDraft(true);
    } else {
      setDays(commitDaysToPickerItems(parentCommit.days));
    }
    setHydrated(true);
  }

  const parentUuids = useMemo(() => {
    if (!parentCommit) return new Set<string>();
    return collectDayUuids(commitDaysToPickerItems(parentCommit.days));
  }, [parentCommit]);

  const handleBuilderChange = (next: ProgramDayPickerItem[]) => {
    setDays(next);
    if (!parentCommit || !hydrated) return;
    const payload: ProgramCommitEditorState = {
      parentCommitId: parentCommit.id,
      days: serializeDays(next),
    };
    draft.saveDraft(payload);
  };

  const handleDiscardDraft = async () => {
    await draft.clearDraft();
    if (parentCommit) {
      setDays(commitDaysToPickerItems(parentCommit.days));
    }
    setRestoredFromDraft(false);
    setConfirmDiscard(false);
    toast.success("Draft discarded");
  };

  // MT-169: Cancel-with-discard.
  const handleCancelDiscard = async () => {
    await draft.clearDraft();
    setConfirmCancel(false);
    router.push(repoUrl("programs", username, slug));
  };

  // -- Commit mutation --
  const mutation = useMutation({
    mutationFn: async (vars: {
      commitName: string;
      commitMessage: string;
      idempotencyKey: string;
    }): Promise<ProgramCommit> => {
      if (!parentCommit) throw new Error("Parent commit not loaded");
      const res = await createProgramCommit(
        username,
        slug,
        {
          name: vars.commitName,
          message: vars.commitMessage,
          parent_commit_id: parentCommit.id,
          days: dayPickerToInput(days),
        },
        vars.idempotencyKey
      );
      return res.data.data;
    },
    onSuccess: async (newCommit) => {
      await draft.clearDraft();
      queryClient.invalidateQueries({
        queryKey: ["program", username, slug],
      });
      queryClient.invalidateQueries({
        queryKey: ["program", username, slug, "commits"],
      });
      queryClient.invalidateQueries({ queryKey: ["programs", "library"] });
      setDialogOpen(false);
      toast.success("Commit created");
      router.push(
        `${repoUrl("programs", username, slug)}?commit=${newCommit.id}`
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
    program?.creator.id ?? null,
  );
  const canCommit = access.canCommit;

  const hasChanges = useMemo(() => {
    if (!parentCommit) return false;
    const parentSerialised = JSON.stringify(
      serializeDays(commitDaysToPickerItems(parentCommit.days))
    );
    const currentSerialised = JSON.stringify(serializeDays(days));
    return parentSerialised !== currentSerialised;
  }, [parentCommit, days]);

  const localValidation = validateDays(days);
  const isContentValid = days.length >= 1 && localValidation === null;
  const canSubmit =
    isContentValid && hasChanges && !mutation.isPending && canCommit;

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
        <section className="app-page commit-editor-page">
          <BackLink href="/library/programs" label="programs" />
          <PageHeader title="Not found" />
          <div className="library-error" role="alert">
            This program doesn&apos;t exist or you don&apos;t have access to it.
          </div>
        </section>
      );
    }
    return (
      <section className="app-page commit-editor-page">
        <div className="library-error" role="alert">
          Couldn&apos;t load this program. Please try again.
        </div>
      </section>
    );
  }

  if (!program) return null;

  if (!canCommit) {
    return (
      <section className="app-page commit-editor-page">
        <BackLink
          href={repoUrl("programs", username, slug)}
          label="program"
        />
        <PageHeader title="New commit" />
        <div className="library-error" role="alert">
          You don&apos;t have permission to create commits on this program.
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
    (draft.draft.data as ProgramCommitEditorState).parentCommitId !==
      parentCommit.id;

  return (
    <section className="app-page commit-editor-page">
      <BackLink
        href={repoUrl("programs", username, slug)}
        label={program.name}
      />
      <PageHeader
        title={`New commit for ${program.name}`}
        description="Edit the program's days below and commit your changes."
      />

      <div className="commit-editor-parent">
        <span className="commit-editor-parent-label">Parent commit</span>
        <span className="repo-commit-hash">
          {parentCommit.hash.slice(0, 7)}
        </span>
        <span className="commit-editor-parent-name">{parentCommit.name}</span>
      </div>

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

      <div className="commit-editor-section">
        <header className="commit-editor-section-header">
          <h2 className="commit-editor-section-title">Days</h2>
          <DraftIndicator lastSavedAt={draft.lastSavedAt} />
        </header>
        <ProgramDayBuilder
          value={days}
          onChange={handleBuilderChange}
          parentUuids={parentUuids}
          disabled={mutation.isPending}
        />
        {localValidation && days.length > 0 ? (
          <p className="field-error" role="alert">
            {localValidation}
          </p>
        ) : null}
      </div>

      <div className="commit-editor-actions">
        <Link
          href={repoUrl("programs", username, slug)}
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
              ? "You don't have permission to commit on this program."
              : !isContentValid
              ? "Add at least one day with valid content."
              : !hasChanges
              ? "No changes vs. the parent commit."
              : undefined
          }
        >
          <GitCommit size={14} aria-hidden="true" />
          {mutation.isPending ? "Committing..." : "Commit"}
        </button>
      </div>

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

      {confirmDiscard ? (
        <ConfirmDialog
          title="Discard draft?"
          message="This will delete your local draft and re-load the days from the parent commit."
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

// -- Serialisation helpers --

function serializeDays(
  days: readonly ProgramDayPickerItem[]
): SerializableDayItem[] {
  return days.map((day) => ({
    uuid: day.uuid,
    isRestDay: day.isRestDay,
    items: day.items.map<SerializableDayPickItem>((item) => ({
      uuid: item.uuid,
      workoutCommitId: item.workoutCommitId,
      workoutCommitSnapshot: { ...item.workoutCommitSnapshot },
      modifiers: item.modifiers,
    })),
  }));
}

function deserializeDays(
  serialised: SerializableDayItem[]
): ProgramDayPickerItem[] {
  return serialised.map((day) => ({
    uuid: day.uuid,
    isRestDay: day.isRestDay,
    items: day.items.map<ProgramDayItemPickerItem>((item) => ({
      uuid: item.uuid,
      workoutCommitId: item.workoutCommitId,
      workoutCommitSnapshot: {
        ...item.workoutCommitSnapshot,
        // Repo slug rework: old IDB drafts may lack these fields.
        ownerUsername: item.workoutCommitSnapshot.ownerUsername ?? "",
        workoutSlug: item.workoutCommitSnapshot.workoutSlug ?? "",
      },
      modifiers: item.modifiers,
    })),
  }));
}
