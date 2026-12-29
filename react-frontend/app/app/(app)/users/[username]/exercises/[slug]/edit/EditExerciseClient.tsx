"use client";

import { useState, useEffect } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import axios from "axios";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Checkbox } from "@/components/ui/Checkbox";
import { PageHeader } from "@/components/ui/PageHeader";
import { Select } from "@/components/ui/select";
import { BackLink } from "@/components/ui/BackLink";
import {
  ExerciseMuscleSelector,
  type MuscleSelection,
} from "@/components/exercises/ExerciseMuscleSelector";
import { useVisibilityTypes } from "@/lib/hooks/useLookups";
import {
  getExercise,
  updateExercise,
  updateExerciseMetadata,
  updateExerciseMuscles,
} from "@/lib/api/exercises";
import { extractErrorMessage } from "@/lib/api/apiConfig";
import { useAuth } from "@/lib/context/AuthContext";
import { STALE_TIMES } from "@/lib/queryClient";
import { repoUrl } from "@/lib/urls/repoUrls";
import type { ApiError, ValidationErrors } from "@/lib/types";

interface UpdateMutationVars {
  username: string;
  slug: string;
  name: string;
  description: string;
  visibility_type_id: number;
  is_library: boolean;
  muscles: MuscleSelection[];
}

export default function EditExerciseClient({
  username,
  slug,
}: {
  username: string;
  slug: string;
}) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const { user, loading: authLoading } = useAuth();
  const visibilityTypes = useVisibilityTypes();

  const queryKey = ["exercise", username, slug] as const;

  const query = useQuery({
    queryKey,
    queryFn: () => getExercise(username, slug).then((res) => res.data.data),
    staleTime: STALE_TIMES.library,
    retry: (failureCount, error) => {
      if (axios.isAxiosError(error) && error.response?.status === 404) {
        return false;
      }
      return failureCount < 1;
    },
  });

  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [visibilityTypeId, setVisibilityTypeId] = useState<number | "">("");
  const [isLibrary, setIsLibrary] = useState(true);
  const [muscles, setMuscles] = useState<MuscleSelection[]>([]);
  const [fieldErrors, setFieldErrors] = useState<ValidationErrors>({});
  const [hydrated, setHydrated] = useState(false);

  // One-shot hydration from server data using the React 19 "set state during
  // render" pattern (no useEffect — the lint rule react-hooks/set-state-in-effect
  // bans cascading effects). Once `hydrated` flips to true the block below
  // becomes a no-op and the user can edit freely.
  if (!hydrated && query.data) {
    const ex = query.data;
    setName(ex.name);
    setDescription(ex.description ?? "");
    setVisibilityTypeId(ex.visibility_type_id);
    setIsLibrary(ex.is_library);
    setMuscles(
      ex.muscles.map((m) => ({
        muscle_id: m.muscle_id,
        category_id: m.category_id,
      }))
    );
    setHydrated(true);
  }

  // Creator-only gate. Once auth + exercise are known, redirect non-creators
  // to the read-only detail page. Done in an effect so the render contract
  // stays pure.
  useEffect(() => {
    if (authLoading) return;
    if (!query.data) return;
    if (user?.id !== query.data.creator.id) {
      router.replace(repoUrl("exercises", username, slug));
    }
  }, [authLoading, user, query.data, router, username, slug]);

  const mutation = useMutation({
    mutationFn: async (vars: UpdateMutationVars) => {
      // PUT is idempotent — all three calls are safe to replay on retry.
      //
      // Since the Reaudit 1 L-BE7 policy split, description updates go
      // to `PUT /exercises/{slug}` (creator-only) and
      // name/visibility/is_library go to the same-creator
      // `PUT /exercises/{slug}/metadata`. The muscle list still has its
      // own endpoint, and tsc enforces the split via the new
      // UpdateExerciseMetadataPayload type.
      await updateExercise(vars.username, vars.slug, {
        description: vars.description,
      });
      const metadataResponse = await updateExerciseMetadata(
        vars.username,
        vars.slug,
        {
          name: vars.name,
          visibility_type_id: vars.visibility_type_id,
          is_library: vars.is_library,
        }
      );
      // The rename may have changed the slug on the backend — use the
      // returned resource's slug for the muscle update so we don't hit
      // 404 on a stale slug.
      const nextSlug = metadataResponse.data.data.slug;
      await updateExerciseMuscles(vars.username, nextSlug, vars.muscles);
      return metadataResponse.data.data;
    },
    onSuccess: (updated) => {
      queryClient.invalidateQueries({ queryKey: ["exercises", "library"] });
      queryClient.invalidateQueries({ queryKey });
      toast.success("Exercise updated");
      router.push(repoUrl("exercises", updated.creator.username, updated.slug));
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

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (mutation.isPending) return;
    setFieldErrors({});

    const errors: ValidationErrors = {};
    if (!name.trim()) errors.name = ["Exercise name is required."];
    if (!visibilityTypeId)
      errors.visibility_type_id = ["Visibility is required."];
    if (Object.keys(errors).length > 0) {
      setFieldErrors(errors);
      return;
    }

    mutation.mutate({
      username,
      slug,
      name: name.trim(),
      description: description.trim(),
      visibility_type_id: Number(visibilityTypeId),
      is_library: isLibrary,
      muscles,
    });
  };

  if (query.isLoading || authLoading) {
    return (
      <section className="app-page exercise-form-page">
        <div className="library-loading" role="status" aria-busy="true">
          Loading exercise...
        </div>
      </section>
    );
  }

  if (query.isError) {
    const status = axios.isAxiosError(query.error)
      ? query.error.response?.status
      : undefined;
    if (status === 404) {
      return (
        <section className="app-page exercise-form-page">
          <BackLink href="/library?types=exercise" label="library" />
          <PageHeader title="Not found" />
          <div className="library-error" role="alert">
            This exercise doesn&apos;t exist or you don&apos;t have access to it.
          </div>
        </section>
      );
    }
    return (
      <section className="app-page exercise-form-page">
        <div className="library-error" role="alert">
          Couldn&apos;t load this exercise. Please try again.
        </div>
      </section>
    );
  }

  // While the redirect effect is running for non-creators, render nothing
  // to avoid flashing the editor.
  if (query.data && user?.id !== query.data.creator.id) {
    return null;
  }

  return (
    <section className="app-page exercise-form-page">
      <BackLink
        href={`/users/${username}/exercises/${slug}`}
        label={query.data?.name ?? "exercise"}
      />
      <PageHeader title="Edit Exercise" />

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
          <Link
            href={repoUrl("exercises", username, slug)}
            className="btn-ghost"
          >
            Cancel
          </Link>
          <button
            type="submit"
            className="btn-primary"
            disabled={mutation.isPending}
          >
            {mutation.isPending ? "Saving..." : "Save Changes"}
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
