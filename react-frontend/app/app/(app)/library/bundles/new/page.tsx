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
import {
  BundleExercisePicker,
  pickerToInput,
  type PickerItem,
} from "@/components/bundles/BundleExercisePicker";
import { CommitMetadataDialog } from "@/components/vcs/CommitMetadataDialog";
import { useVisibilityTypes } from "@/lib/hooks/useLookups";
import { createBundle } from "@/lib/api/bundles";
import {
  extractErrorMessage,
  newIdempotencyKey,
} from "@/lib/api/apiConfig";
import { useAuth } from "@/lib/context/AuthContext";
import { repoUrl } from "@/lib/urls/repoUrls";
import type {
  ApiError,
  BundleExerciseInput,
  ExerciseBundle,
  ValidationErrors,
} from "@/lib/types";

/**
 * Create a new exercise bundle.
 *
 * Per Audit 12 / architecture doc Repo Creation: repos cannot be empty.
 * The page has three elements in order:
 *
 *   1. Metadata form (name / description / visibility / is_library)
 *   2. BundleExercisePicker — must contain ≥1 exercise
 *   3. [Create Bundle] button → opens CommitMetadataDialog
 *
 * The [Create Bundle] button does NOT submit directly. It opens a modal
 * that captures `commit_name` + `commit_message` with prefilled defaults,
 * and the modal's [Commit] button fires the single atomic POST with the
 * full payload.
 *
 * On success → navigate to the new bundle's detail page.
 * On 422 → inline field errors. Metadata errors map to the form; commit
 * metadata errors map to the dialog; content errors render under the
 * picker.
 */

interface SubmitVars {
  payload: {
    name: string;
    description: string;
    visibility_type_id: number;
    is_library: boolean;
    commit_name: string;
    commit_message: string;
    exercises: BundleExerciseInput[];
  };
  idempotencyKey: string;
}

export default function NewBundlePage() {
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
  const [picked, setPicked] = useState<PickerItem[]>([]);

  // Field errors — covers metadata, content ("exercises"), and commit fields.
  const [fieldErrors, setFieldErrors] = useState<ValidationErrors>({});

  // Dialog state
  const [dialogOpen, setDialogOpen] = useState(false);

  const mutation = useMutation({
    mutationFn: async (vars: SubmitVars): Promise<ExerciseBundle> => {
      if (!user) throw new Error("Not authenticated");
      const res = await createBundle(user.username, vars.payload, vars.idempotencyKey);
      return res.data.data;
    },
    onSuccess: (bundle) => {
      queryClient.invalidateQueries({ queryKey: ["bundles", "library"] });
      toast.success("Bundle created");
      router.push(repoUrl("bundles", bundle.creator.username, bundle.slug));
    },
    onError: (error: unknown) => {
      if (axios.isAxiosError(error)) {
        const status = error.response?.status;
        const data = error.response?.data as ApiError | undefined;
        if (status === 422 && data?.errors) {
          setFieldErrors(data.errors);
          // The 422 errors could include either metadata fields
          // (name/description/visibility_type_id/exercises) OR commit
          // metadata fields (commit_name/commit_message). If ONLY the
          // latter fail, we keep the dialog open so the user can fix
          // them in-place. Otherwise close the dialog to surface the
          // form-level errors.
          const hasMetadataError =
            !!data.errors.name ||
            !!data.errors.description ||
            !!data.errors.visibility_type_id ||
            !!data.errors.is_library ||
            !!data.errors.exercises;
          if (hasMetadataError) {
            setDialogOpen(false);
          }
        }
      }
    },
  });

  // Drill down into the exercises-array field errors. Laravel returns
  // keys like `exercises`, `exercises.0.exercise_id`, etc. We surface the
  // first matching error string (if any) under the Content section.
  const contentError: string | undefined = (() => {
    if (fieldErrors.exercises?.[0]) return fieldErrors.exercises[0];
    const nestedKey = Object.keys(fieldErrors).find((k) =>
      k.startsWith("exercises.")
    );
    return nestedKey ? fieldErrors[nestedKey]?.[0] : undefined;
  })();

  const isMetadataValid =
    name.trim().length > 0 &&
    visibilityTypeId !== "" &&
    !visibilityTypes.isLoading;
  const isContentValid = picked.length >= 1;
  const canOpenDialog = isMetadataValid && isContentValid && !mutation.isPending;

  const handleOpenDialog = (e: React.FormEvent) => {
    e.preventDefault();
    if (!canOpenDialog) {
      // Populate metadata-side inline errors even though the button is
      // disabled — belt-and-suspenders for form-level aria correctness.
      const errors: ValidationErrors = {};
      if (!name.trim()) errors.name = ["Bundle name is required."];
      if (visibilityTypeId === "")
        errors.visibility_type_id = ["Visibility is required."];
      if (picked.length === 0)
        errors.exercises = ["Add at least one exercise to the bundle."];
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
        exercises: pickerToInput(picked),
      },
      idempotencyKey: newIdempotencyKey(),
    });
  };

  return (
    <section className="app-page exercise-form-page">
      <PageHeader
        title="New Bundle"
        description="Group exercises into a reusable, versionable bundle."
      />

      <form className="exercise-form" onSubmit={handleOpenDialog} noValidate>
        {/* ── Metadata ───────────────────────────────────────────────── */}
        <div className="form-field">
          <label htmlFor="bundle-name" className="form-label">
            Name
          </label>
          <input
            id="bundle-name"
            type="text"
            className="form-input"
            value={name}
            onChange={(e) => setName(e.target.value)}
            maxLength={255}
            required
            aria-invalid={fieldErrors.name ? "true" : undefined}
            aria-describedby={fieldErrors.name ? "bundle-name-error" : undefined}
          />
          {fieldErrors.name ? (
            <p id="bundle-name-error" className="field-error">
              {fieldErrors.name[0]}
            </p>
          ) : null}
        </div>

        <div className="form-field">
          <label htmlFor="bundle-description" className="form-label">
            Description
          </label>
          <textarea
            id="bundle-description"
            className="form-input"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            maxLength={10000}
            aria-invalid={fieldErrors.description ? "true" : undefined}
            aria-describedby={
              fieldErrors.description ? "bundle-description-error" : undefined
            }
          />
          {fieldErrors.description ? (
            <p id="bundle-description-error" className="field-error">
              {fieldErrors.description[0]}
            </p>
          ) : null}
        </div>

        <div className="form-field">
          <label htmlFor="bundle-visibility" className="form-label">
            Visibility
          </label>
          <Select
            id="bundle-visibility"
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
                ? "bundle-visibility-error"
                : undefined
            }
            disabled={visibilityTypes.isLoading}
          />
          {fieldErrors.visibility_type_id ? (
            <p id="bundle-visibility-error" className="field-error">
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
                Uncheck to hide this bundle from your main library view.
              </span>
            </span>
          </label>
        </div>

        {/* ── Content ────────────────────────────────────────────────── */}
        <div className="form-field">
          <span className="form-label">
            Exercises <span className="form-label-required">*required</span>
          </span>
          <BundleExercisePicker
            value={picked}
            onChange={setPicked}
            disabled={mutation.isPending}
          />
          {contentError ? (
            <p className="field-error" role="alert">
              {contentError}
            </p>
          ) : null}
        </div>

        {/* ── Actions ────────────────────────────────────────────────── */}
        <div className="exercise-form-actions">
          <Link href="/library?types=bundle" className="btn-ghost">
            Cancel
          </Link>
          <button
            type="submit"
            className="btn-primary"
            disabled={!canOpenDialog}
          >
            {mutation.isPending ? "Creating..." : "Create Bundle"}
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
        description="Name and message for the bundle's first commit. You can keep the defaults or customize them."
        submitLabel="Create bundle"
        submittingLabel="Creating..."
        defaultName="Initial commit"
        defaultMessage={`First version of ${name.trim() || "this bundle"}.`}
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
