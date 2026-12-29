"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import axios from "axios";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Checkbox } from "@/components/ui/Checkbox";
import { PageHeader } from "@/components/ui/PageHeader";
import { Select } from "@/components/ui/select";
import { BlockBuilder } from "@/components/workouts/BlockBuilder";
import {
  blockPickerToInput,
  validateBlocks,
  type BlockPickerItem,
} from "@/components/workouts/blockTree";
import { CommitMetadataDialog } from "@/components/vcs/CommitMetadataDialog";
import { useVisibilityTypes } from "@/lib/hooks/useLookups";
import { createWorkout } from "@/lib/api/workouts";
import {
  extractErrorMessage,
  newIdempotencyKey,
} from "@/lib/api/apiConfig";
import { useAuth } from "@/lib/context/AuthContext";
import { repoUrl } from "@/lib/urls/repoUrls";
import type {
  ApiError,
  CreateWorkoutPayload,
  Workout,
  ValidationErrors,
} from "@/lib/types";

/**
 * Create a new workout.
 *
 * Per Audit 12 / architecture doc Repo Creation: repos cannot be empty.
 * The page has three elements in order:
 *
 *   1. Metadata form (name / description / visibility / is_library)
 *   2. SimpleWorkoutBlockBuilder — must contain ≥1 block, every block
 *      must have ≥1 exercise (mirrors the backend rule)
 *   3. [Create Workout] button → opens CommitMetadataDialog
 *
 * The button does NOT submit directly. The modal's [Commit] button fires
 * the single atomic POST with the full payload.
 *
 * On success → navigate to the new workout's detail page.
 * On 422 → inline field errors. Metadata errors map to the form; commit
 * metadata errors stay in the dialog; content errors render under the
 * builder.
 */

interface SubmitVars {
  payload: CreateWorkoutPayload;
  idempotencyKey: string;
}

export default function NewWorkoutPage() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const { user } = useAuth();
  const visibilityTypes = useVisibilityTypes();

  // Metadata
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [visibilityTypeId, setVisibilityTypeId] = useState<number | "">("");
  const [isLibrary, setIsLibrary] = useState(true);

  // Content
  const [blocks, setBlocks] = useState<BlockPickerItem[]>([]);

  // Field errors — covers metadata, content ("blocks"), and commit fields.
  const [fieldErrors, setFieldErrors] = useState<ValidationErrors>({});

  // Dialog state
  const [dialogOpen, setDialogOpen] = useState(false);

  const mutation = useMutation({
    mutationFn: async (vars: SubmitVars): Promise<Workout> => {
      if (!user) throw new Error("Not authenticated");
      const res = await createWorkout(user.username, vars.payload, vars.idempotencyKey);
      return res.data.data;
    },
    onSuccess: (workout) => {
      queryClient.invalidateQueries({ queryKey: ["workouts", "library"] });
      toast.success("Workout created");
      router.push(repoUrl("workouts", workout.creator.username, workout.slug));
    },
    onError: (error: unknown) => {
      if (axios.isAxiosError(error)) {
        const status = error.response?.status;
        const data = error.response?.data as ApiError | undefined;
        if (status === 422 && data?.errors) {
          setFieldErrors(data.errors);
          // The 422 errors could include either metadata fields
          // (name/description/visibility_type_id/blocks) OR commit
          // metadata fields (commit_name/commit_message). If ONLY the
          // latter fail, keep the dialog open so the user can fix them
          // in-place. Otherwise close the dialog to surface the
          // form-level errors.
          const hasMetadataError =
            !!data.errors.name ||
            !!data.errors.description ||
            !!data.errors.visibility_type_id ||
            !!data.errors.is_library ||
            !!data.errors.blocks ||
            Object.keys(data.errors).some((k) => k.startsWith("blocks."));
          if (hasMetadataError) {
            setDialogOpen(false);
          }
        }
      }
    },
  });

  // Drill down into nested blocks-array field errors. Laravel returns keys
  // like `blocks`, `blocks.0.exercises.0.exercise_id`, etc. Surface the
  // first matching error string under the Content section.
  const contentError: string | undefined = (() => {
    if (fieldErrors.blocks?.[0]) return fieldErrors.blocks[0];
    const nestedKey = Object.keys(fieldErrors).find((k) =>
      k.startsWith("blocks.")
    );
    return nestedKey ? fieldErrors[nestedKey]?.[0] : undefined;
  })();

  // Client-side validation. Mirrors the backend rules so the user sees
  // problems before round-tripping. The server is still authoritative.
  const localValidation = validateBlocks(blocks);
  const isMetadataValid =
    name.trim().length > 0 &&
    visibilityTypeId !== "" &&
    !visibilityTypes.isLoading;
  const isContentValid = blocks.length >= 1 && localValidation === null;
  const canOpenDialog = isMetadataValid && isContentValid && !mutation.isPending;

  const handleOpenDialog = (e: React.FormEvent) => {
    e.preventDefault();
    if (!canOpenDialog) {
      const errors: ValidationErrors = {};
      if (!name.trim()) errors.name = ["Workout name is required."];
      if (visibilityTypeId === "")
        errors.visibility_type_id = ["Visibility is required."];
      if (blocks.length === 0)
        errors.blocks = ["Add at least one block to the workout."];
      else if (localValidation) errors.blocks = [localValidation];
      setFieldErrors(errors);
      return;
    }
    setFieldErrors({});
    setDialogOpen(true);
  };

  const handleConfirmCommit = (commitName: string, commitMessage: string) => {
    if (mutation.isPending) return;
    if (!isMetadataValid || !isContentValid) return;
    mutation.mutate({
      payload: {
        name: name.trim(),
        description: description.trim(),
        visibility_type_id: Number(visibilityTypeId),
        is_library: isLibrary,
        commit_name: commitName || "Initial commit",
        commit_message: commitMessage,
        blocks: blockPickerToInput(blocks),
      },
      idempotencyKey: newIdempotencyKey(),
    });
  };

  return (
    <section className="app-page exercise-form-page">
      <PageHeader
        title="New Workout"
        description="Build a workout from blocks of exercises. Add nested supersets, circuits, and AMRAPs by using the 'Add nested block' button inside any block."
      />

      <form className="exercise-form" onSubmit={handleOpenDialog} noValidate>
        {/* ── Metadata ───────────────────────────────────────────────── */}
        <div className="form-field">
          <label htmlFor="workout-name" className="form-label">
            Name
          </label>
          <input
            id="workout-name"
            type="text"
            className="form-input"
            value={name}
            onChange={(e) => setName(e.target.value)}
            maxLength={255}
            required
            aria-invalid={fieldErrors.name ? "true" : undefined}
            aria-describedby={fieldErrors.name ? "workout-name-error" : undefined}
          />
          {fieldErrors.name ? (
            <p id="workout-name-error" className="field-error">
              {fieldErrors.name[0]}
            </p>
          ) : null}
        </div>

        <div className="form-field">
          <label htmlFor="workout-description" className="form-label">
            Description
          </label>
          <textarea
            id="workout-description"
            className="form-input"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            maxLength={10000}
            aria-invalid={fieldErrors.description ? "true" : undefined}
            aria-describedby={
              fieldErrors.description ? "workout-description-error" : undefined
            }
          />
          {fieldErrors.description ? (
            <p id="workout-description-error" className="field-error">
              {fieldErrors.description[0]}
            </p>
          ) : null}
        </div>

        <div className="form-field">
          <label htmlFor="workout-visibility" className="form-label">
            Visibility
          </label>
          <Select
            id="workout-visibility"
            valueType="number"
            options={
              visibilityTypes.data?.map((vt) => ({
                value: String(vt.id),
                label: vt.name,
              })) ?? []
            }
            value={visibilityTypeId}
            onValueChange={setVisibilityTypeId}
            placeholder="Select visibility..."
            aria-required="true"
            aria-invalid={fieldErrors.visibility_type_id ? "true" : undefined}
            aria-describedby={
              fieldErrors.visibility_type_id
                ? "workout-visibility-error"
                : undefined
            }
            disabled={visibilityTypes.isLoading}
          />
          {fieldErrors.visibility_type_id ? (
            <p id="workout-visibility-error" className="field-error">
              {fieldErrors.visibility_type_id[0]}
            </p>
          ) : null}
        </div>

        <div className="form-field">
          <label className="form-checkbox">
            <Checkbox
              checked={isLibrary}
              onChange={(e) => setIsLibrary(e.target.checked)}
            />
            <span>
              Show in my library
              <span className="form-checkbox-help">
                Uncheck to hide this workout from your main library view.
              </span>
            </span>
          </label>
        </div>

        {/* ── Content ────────────────────────────────────────────────── */}
        <div className="form-field">
          <span className="form-label">
            Blocks <span className="form-label-required">*required</span>
          </span>
          <BlockBuilder
            value={blocks}
            onChange={setBlocks}
            disabled={mutation.isPending}
          />
          {contentError ? (
            <p className="field-error" role="alert">
              {contentError}
            </p>
          ) : localValidation && blocks.length > 0 ? (
            <p className="field-error" role="alert">
              {localValidation}
            </p>
          ) : null}
        </div>

        {/* ── Actions ────────────────────────────────────────────────── */}
        <div className="exercise-form-actions">
          <Link href="/library?types=workout" className="btn-ghost">
            Cancel
          </Link>
          <button
            type="submit"
            className="btn-primary"
            disabled={!canOpenDialog}
          >
            {mutation.isPending ? "Creating..." : "Create Workout"}
          </button>
        </div>

        {mutation.isError && !axios.isAxiosError(mutation.error) ? (
          <p className="form-error" role="alert">
            {extractErrorMessage(mutation.error)}
          </p>
        ) : null}
      </form>

      {/* ── Commit metadata dialog ─────────────────────────────────── */}
      <CommitMetadataDialog
        isOpen={dialogOpen}
        title="Initial commit"
        description="Name and message for the workout's first commit. You can keep the defaults or customize them."
        submitLabel="Create workout"
        submittingLabel="Creating..."
        defaultName="Initial commit"
        defaultMessage={`First version of ${name.trim() || "this workout"}.`}
        isSubmitting={mutation.isPending}
        fieldErrors={fieldErrors}
        onConfirm={handleConfirmCommit}
        onCancel={() => {
          if (mutation.isPending) return;
          setDialogOpen(false);
        }}
      />
    </section>
  );
}
