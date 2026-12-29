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
  ExerciseMuscleSelector,
  type MuscleSelection,
} from "@/components/exercises/ExerciseMuscleSelector";
import { useVisibilityTypes } from "@/lib/hooks/useLookups";
import { createExercise } from "@/lib/api/exercises";
import {
  extractErrorMessage,
  newIdempotencyKey,
} from "@/lib/api/apiConfig";
import { useAuth } from "@/lib/context/AuthContext";
import { repoUrl } from "@/lib/urls/repoUrls";
import type { ApiError, Exercise, ValidationErrors } from "@/lib/types";

interface CreateMutationVars {
  name: string;
  description: string;
  visibility_type_id: number;
  is_library: boolean;
  muscles: MuscleSelection[];
  idempotencyKey: string;
}

export default function NewExercisePage() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const { user } = useAuth();
  const visibilityTypes = useVisibilityTypes();

  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [visibilityTypeId, setVisibilityTypeId] = useState<number | "">("");
  const [isLibrary, setIsLibrary] = useState(true);
  const [muscles, setMuscles] = useState<MuscleSelection[]>([]);
  const [fieldErrors, setFieldErrors] = useState<ValidationErrors>({});

  const mutation = useMutation({
    mutationFn: async (vars: CreateMutationVars): Promise<Exercise> => {
      // Single atomic call: backend's StoreExerciseRequest accepts `muscles`
      // inline and handles them in the same DB transaction. Avoids the
      // partial-success window of a two-call create-then-update flow, which
      // would leave the exercise created but the muscles unset on a network
      // hiccup between the two requests.
      if (!user) throw new Error("Not authenticated");
      const created = await createExercise(
        user.username,
        {
          name: vars.name,
          description: vars.description,
          visibility_type_id: vars.visibility_type_id,
          is_library: vars.is_library,
          muscles: vars.muscles,
        },
        vars.idempotencyKey
      );
      return created.data.data;
    },
    onSuccess: (exercise) => {
      // Invalidate the library list so the new exercise appears immediately.
      queryClient.invalidateQueries({ queryKey: ["exercises", "library"] });
      toast.success("Exercise created");
      router.push(repoUrl("exercises", exercise.creator.username, exercise.slug));
    },
    onError: (error: unknown) => {
      if (axios.isAxiosError(error)) {
        const status = error.response?.status;
        const data = error.response?.data as ApiError | undefined;
        if (status === 422 && data?.errors) {
          setFieldErrors(data.errors);
          // Global error toast is suppressed for 422s by the QueryCache config.
        }
        // Other errors flow through the global MutationCache toast.
      }
    },
  });

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (mutation.isPending) return;
    setFieldErrors({});

    // Client-side validation: required fields.
    const errors: ValidationErrors = {};
    if (!name.trim()) errors.name = ["Exercise name is required."];
    if (!visibilityTypeId)
      errors.visibility_type_id = ["Visibility is required."];
    if (Object.keys(errors).length > 0) {
      setFieldErrors(errors);
      return;
    }

    mutation.mutate({
      name: name.trim(),
      description: description.trim(),
      visibility_type_id: Number(visibilityTypeId),
      is_library: isLibrary,
      muscles,
      idempotencyKey: newIdempotencyKey(),
    });
  };

  return (
    <section className="app-page exercise-form-page">
      <PageHeader
        title="New Exercise"
        description="Create a new exercise for your library."
      />

      <form className="exercise-form" onSubmit={handleSubmit} noValidate>
        <div className="form-field">
          <label htmlFor="ex-name" className="form-label">
            Name
          </label>
          <input
            id="ex-name"
            type="text"
            className="form-input"
            value={name}
            onChange={(e) => setName(e.target.value)}
            maxLength={255}
            required
            aria-invalid={fieldErrors.name ? "true" : undefined}
            aria-describedby={fieldErrors.name ? "ex-name-error" : undefined}
          />
          {fieldErrors.name ? (
            <p id="ex-name-error" className="field-error">
              {fieldErrors.name[0]}
            </p>
          ) : null}
        </div>

        <div className="form-field">
          <label htmlFor="ex-description" className="form-label">
            Description
          </label>
          <textarea
            id="ex-description"
            className="form-input"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            maxLength={10000}
            aria-invalid={fieldErrors.description ? "true" : undefined}
            aria-describedby={
              fieldErrors.description ? "ex-description-error" : undefined
            }
          />
          {fieldErrors.description ? (
            <p id="ex-description-error" className="field-error">
              {fieldErrors.description[0]}
            </p>
          ) : null}
        </div>

        <div className="form-field">
          <label htmlFor="ex-visibility" className="form-label">
            Visibility
          </label>
          <Select
            id="ex-visibility"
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
                ? "ex-visibility-error"
                : undefined
            }
            disabled={visibilityTypes.isLoading}
          />
          {fieldErrors.visibility_type_id ? (
            <p id="ex-visibility-error" className="field-error">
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
                Uncheck to keep this exercise hidden from your main library
                view (still usable in workouts).
              </span>
            </span>
          </label>
        </div>

        <div className="form-field">
          <span className="form-label">Muscles</span>
          <ExerciseMuscleSelector
            value={muscles}
            onChange={setMuscles}
            disabled={mutation.isPending}
          />
        </div>

        <div className="exercise-form-actions">
          <Link href="/library?types=exercise" className="btn-ghost">
            Cancel
          </Link>
          <button
            type="submit"
            className="btn-primary"
            disabled={mutation.isPending}
          >
            {mutation.isPending ? "Creating..." : "Create Exercise"}
          </button>
        </div>

        {mutation.isError && !axios.isAxiosError(mutation.error) ? (
          <p className="form-error" role="alert">
            {extractErrorMessage(mutation.error)}
          </p>
        ) : null}
      </form>
    </section>
  );
}
