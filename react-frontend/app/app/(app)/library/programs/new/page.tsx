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
import { ProgramDayBuilder } from "@/components/programs/ProgramDayBuilder";
import {
  dayPickerToInput,
  validateDays,
  type ProgramDayPickerItem,
} from "@/components/programs/dayTree";
import { CommitMetadataDialog } from "@/components/vcs/CommitMetadataDialog";
import { useVisibilityTypes } from "@/lib/hooks/useLookups";
import { createProgram } from "@/lib/api/programs";
import {
  extractErrorMessage,
  newIdempotencyKey,
} from "@/lib/api/apiConfig";
import { useAuth } from "@/lib/context/AuthContext";
import { repoUrl } from "@/lib/urls/repoUrls";
import type {
  ApiError,
  CreateProgramPayload,
  Program,
  ValidationErrors,
} from "@/lib/types";

/**
 * Create a new program.
 *
 * Per Audit 12 / architecture doc Repo Creation: repos cannot be empty.
 * The page has three elements in order:
 *
 *   1. Metadata form (name / description / visibility / is_library)
 *   2. ProgramDayBuilder — must contain ≥1 day, training days must
 *      have ≥1 item (mirrors the backend rule).
 *   3. [Create Program] button → opens CommitMetadataDialog
 *
 * The button does NOT submit directly. The modal's [Commit] button
 * fires the single atomic POST with the full payload.
 */

interface SubmitVars {
  payload: CreateProgramPayload;
  idempotencyKey: string;
}

export default function NewProgramPage() {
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
  const [days, setDays] = useState<ProgramDayPickerItem[]>([]);

  // Field errors — covers metadata, content ("days"), and commit fields.
  const [fieldErrors, setFieldErrors] = useState<ValidationErrors>({});

  // Dialog state
  const [dialogOpen, setDialogOpen] = useState(false);

  const mutation = useMutation({
    mutationFn: async (vars: SubmitVars): Promise<Program> => {
      if (!user) throw new Error("Not authenticated");
      const res = await createProgram(user.username, vars.payload, vars.idempotencyKey);
      return res.data.data;
    },
    onSuccess: (program) => {
      queryClient.invalidateQueries({ queryKey: ["programs", "library"] });
      toast.success("Program created");
      router.push(repoUrl("programs", program.creator.username, program.slug));
    },
    onError: (error: unknown) => {
      if (axios.isAxiosError(error)) {
        const status = error.response?.status;
        const data = error.response?.data as ApiError | undefined;
        if (status === 422 && data?.errors) {
          setFieldErrors(data.errors);
          const hasMetadataError =
            !!data.errors.name ||
            !!data.errors.description ||
            !!data.errors.visibility_type_id ||
            !!data.errors.is_library ||
            !!data.errors.days ||
            Object.keys(data.errors).some((k) => k.startsWith("days."));
          if (hasMetadataError) {
            setDialogOpen(false);
          }
        }
      }
    },
  });

  const contentError: string | undefined = (() => {
    if (fieldErrors.days?.[0]) return fieldErrors.days[0];
    const nestedKey = Object.keys(fieldErrors).find((k) =>
      k.startsWith("days.")
    );
    return nestedKey ? fieldErrors[nestedKey]?.[0] : undefined;
  })();

  // Client-side validation mirrors backend rules.
  const localValidation = validateDays(days);
  const isMetadataValid =
    name.trim().length > 0 &&
    visibilityTypeId !== "" &&
    !visibilityTypes.isLoading;
  const isContentValid = days.length >= 1 && localValidation === null;
  const canOpenDialog = isMetadataValid && isContentValid && !mutation.isPending;

  const handleOpenDialog = (e: React.FormEvent) => {
    e.preventDefault();
    if (!canOpenDialog) {
      const errors: ValidationErrors = {};
      if (!name.trim()) errors.name = ["Program name is required."];
      if (visibilityTypeId === "")
        errors.visibility_type_id = ["Visibility is required."];
      if (days.length === 0)
        errors.days = ["Add at least one day to the program."];
      else if (localValidation) errors.days = [localValidation];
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
        days: dayPickerToInput(days),
      },
      idempotencyKey: newIdempotencyKey(),
    });
  };

  return (
    <section className="app-page exercise-form-page">
      <PageHeader
        title="New Program"
        description="Schedule workouts across a sequence of days. Use rest days for recovery and pin workouts to specific commits so your program stays stable."
      />

      <form className="exercise-form" onSubmit={handleOpenDialog} noValidate>
        <div className="form-field">
          <label htmlFor="program-name" className="form-label">
            Name
          </label>
          <input
            id="program-name"
            type="text"
            className="form-input"
            value={name}
            onChange={(e) => setName(e.target.value)}
            maxLength={255}
            required
            aria-invalid={fieldErrors.name ? "true" : undefined}
            aria-describedby={fieldErrors.name ? "program-name-error" : undefined}
          />
          {fieldErrors.name ? (
            <p id="program-name-error" className="field-error">
              {fieldErrors.name[0]}
            </p>
          ) : null}
        </div>

        <div className="form-field">
          <label htmlFor="program-description" className="form-label">
            Description
          </label>
          <textarea
            id="program-description"
            className="form-input"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            maxLength={10000}
            aria-invalid={fieldErrors.description ? "true" : undefined}
            aria-describedby={
              fieldErrors.description ? "program-description-error" : undefined
            }
          />
          {fieldErrors.description ? (
            <p id="program-description-error" className="field-error">
              {fieldErrors.description[0]}
            </p>
          ) : null}
        </div>

        <div className="form-field">
          <label htmlFor="program-visibility" className="form-label">
            Visibility
          </label>
          <Select
            id="program-visibility"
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
                ? "program-visibility-error"
                : undefined
            }
            disabled={visibilityTypes.isLoading}
          />
          {fieldErrors.visibility_type_id ? (
            <p id="program-visibility-error" className="field-error">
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
                Uncheck to hide this program from your main library view.
              </span>
            </span>
          </label>
        </div>

        <div className="form-field">
          <span className="form-label">
            Days <span className="form-label-required">*required</span>
          </span>
          <ProgramDayBuilder
            value={days}
            onChange={setDays}
            disabled={mutation.isPending}
          />
          {contentError ? (
            <p className="field-error" role="alert">
              {contentError}
            </p>
          ) : localValidation && days.length > 0 ? (
            <p className="field-error" role="alert">
              {localValidation}
            </p>
          ) : null}
        </div>

        <div className="exercise-form-actions">
          <Link href="/library?types=program" className="btn-ghost">
            Cancel
          </Link>
          <button
            type="submit"
            className="btn-primary"
            disabled={!canOpenDialog}
          >
            {mutation.isPending ? "Creating..." : "Create Program"}
          </button>
        </div>

        {mutation.isError && !axios.isAxiosError(mutation.error) ? (
          <p className="form-error" role="alert">
            {extractErrorMessage(mutation.error)}
          </p>
        ) : null}
      </form>

      <CommitMetadataDialog
        isOpen={dialogOpen}
        title="Initial commit"
        description="Name and message for the program's first commit. You can keep the defaults or customize them."
        submitLabel="Create program"
        submittingLabel="Creating..."
        defaultName="Initial commit"
        defaultMessage={`First version of ${name.trim() || "this program"}.`}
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
