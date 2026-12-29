"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import axios from "axios";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Checkbox } from "@/components/ui/Checkbox";
import { PageHeader } from "@/components/ui/PageHeader";
import { Select } from "@/components/ui/select";
import { BackLink } from "@/components/ui/BackLink";
import { useVisibilityTypes } from "@/lib/hooks/useLookups";
import {
  getProgram,
  updateProgram,
  updateProgramMetadata,
} from "@/lib/api/programs";
import { extractErrorMessage } from "@/lib/api/apiConfig";
import { useAuth } from "@/lib/context/AuthContext";
import { useRepoAccessRole } from "@/lib/hooks/useRepoAccessRole";
import { STALE_TIMES } from "@/lib/queryClient";
import { repoUrl } from "@/lib/urls/repoUrls";
import type {
  ApiError,
  Program,
  ValidationErrors,
} from "@/lib/types";

export default function EditProgramClient({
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

  const query = useQuery({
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

  const access = useRepoAccessRole(
    user?.id ?? null,
    query.data?.creator.id ?? null,
  );

  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [visibilityTypeId, setVisibilityTypeId] = useState<number | "">("");
  const [isLibrary, setIsLibrary] = useState(true);
  const [hydrated, setHydrated] = useState(false);
  const [descriptionErrors, setDescriptionErrors] = useState<ValidationErrors>(
    {}
  );
  const [metadataErrors, setMetadataErrors] = useState<ValidationErrors>({});

  if (!hydrated && query.data) {
    setName(query.data.name);
    setDescription(query.data.description ?? "");
    setVisibilityTypeId(query.data.visibility_type_id);
    setIsLibrary(query.data.is_library);
    setHydrated(true);
  }

  useEffect(() => {
    if (authLoading || query.isLoading) return;
    if (!query.data || !user) return;
    if (!access.canEditDescription) {
      router.replace(repoUrl("programs", username, slug));
    }
  }, [
    authLoading,
    query.isLoading,
    query.data,
    user,
    access.canEditDescription,
    username,
    slug,
    router,
  ]);

  const descriptionMutation = useMutation({
    mutationFn: (data: { description: string }): Promise<Program> =>
      updateProgram(username, slug, data).then((res) => res.data.data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["library"] });
      queryClient.invalidateQueries({ queryKey: ["program", username, slug] });
      toast.success("Description updated");
    },
    onError: (error: unknown) => {
      if (axios.isAxiosError(error)) {
        const status = error.response?.status;
        const data = error.response?.data as ApiError | undefined;
        if (status === 422 && data?.errors) {
          setDescriptionErrors(data.errors);
        }
      }
    },
  });

  const metadataMutation = useMutation({
    mutationFn: (data: {
      name: string;
      visibility_type_id: number;
      is_library: boolean;
    }): Promise<Program> =>
      updateProgramMetadata(username, slug, data).then((res) => res.data.data),
    onSuccess: (updated) => {
      queryClient.invalidateQueries({ queryKey: ["library"] });
      queryClient.invalidateQueries({ queryKey: ["program", username, slug] });
      toast.success("Program metadata updated");
      router.push(repoUrl("programs", updated.creator.username, updated.slug));
    },
    onError: (error: unknown) => {
      if (axios.isAxiosError(error)) {
        const status = error.response?.status;
        const data = error.response?.data as ApiError | undefined;
        if (status === 422 && data?.errors) {
          setMetadataErrors(data.errors);
        }
      }
    },
  });

  const handleDescriptionSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (descriptionMutation.isPending) return;
    setDescriptionErrors({});
    descriptionMutation.mutate({ description: description.trim() });
  };

  const handleMetadataSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (metadataMutation.isPending) return;
    setMetadataErrors({});

    const errors: ValidationErrors = {};
    if (!name.trim()) errors.name = ["Program name is required."];
    if (!visibilityTypeId)
      errors.visibility_type_id = ["Visibility is required."];
    if (Object.keys(errors).length > 0) {
      setMetadataErrors(errors);
      return;
    }

    metadataMutation.mutate({
      name: name.trim(),
      visibility_type_id: Number(visibilityTypeId),
      is_library: isLibrary,
    });
  };

  if (query.isLoading || authLoading) {
    return (
      <section className="app-page exercise-form-page">
        <div className="library-loading" role="status" aria-busy="true">
          Loading program...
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
          <BackLink href="/library?types=program" label="library" />
          <PageHeader title="Not found" />
          <div className="library-error" role="alert">
            This program doesn&apos;t exist or you don&apos;t have access to it.
          </div>
        </section>
      );
    }
    return (
      <section className="app-page exercise-form-page">
        <div className="library-error" role="alert">
          Couldn&apos;t load this program. Please try again.
        </div>
      </section>
    );
  }

  if (!query.data) return null;
  if (user && !access.canEditDescription) return null;

  return (
    <section className="app-page exercise-form-page">
      <BackLink
        href={`/users/${username}/programs/${slug}`}
        label={query.data?.name ?? "program"}
      />
      <PageHeader
        title="Edit Program"
        description="Update the program's description, name, visibility, and library status. To change the days, create a new commit from the Content tab."
      />

      <form
        className="exercise-form"
        onSubmit={handleDescriptionSubmit}
        noValidate
      >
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
            aria-invalid={descriptionErrors.description ? "true" : undefined}
            aria-describedby={
              descriptionErrors.description
                ? "program-description-error"
                : undefined
            }
          />
          {descriptionErrors.description ? (
            <p id="program-description-error" className="field-error">
              {descriptionErrors.description[0]}
            </p>
          ) : null}
        </div>

        <div className="exercise-form-actions">
          <Link
            href={repoUrl("programs", username, slug)}
            className="btn-ghost"
          >
            Cancel
          </Link>
          <button
            type="submit"
            className="btn-primary"
            disabled={descriptionMutation.isPending}
          >
            {descriptionMutation.isPending ? "Saving..." : "Save description"}
          </button>
        </div>

        {descriptionMutation.isError &&
        !axios.isAxiosError(descriptionMutation.error) ? (
          <p className="form-error" role="alert">
            {extractErrorMessage(descriptionMutation.error)}
          </p>
        ) : null}
      </form>

      <hr className="form-divider" />

      <form
        className="exercise-form"
        onSubmit={handleMetadataSubmit}
        noValidate
      >
        <h2 className="form-section-title">Metadata</h2>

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
                aria-invalid={metadataErrors.name ? "true" : undefined}
                aria-describedby={
                  metadataErrors.name ? "program-name-error" : undefined
                }
              />
              {metadataErrors.name ? (
                <p id="program-name-error" className="field-error">
                  {metadataErrors.name[0]}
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
                aria-invalid={
                  metadataErrors.visibility_type_id ? "true" : undefined
                }
                aria-describedby={
                  metadataErrors.visibility_type_id
                    ? "program-visibility-error"
                    : undefined
                }
                disabled={visibilityTypes.isLoading}
              />
              {metadataErrors.visibility_type_id ? (
                <p id="program-visibility-error" className="field-error">
                  {metadataErrors.visibility_type_id[0]}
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

            <div className="exercise-form-actions">
              <button
                type="submit"
                className="btn-primary"
                disabled={metadataMutation.isPending}
              >
                {metadataMutation.isPending ? "Saving..." : "Save metadata"}
              </button>
            </div>

        {metadataMutation.isError &&
        !axios.isAxiosError(metadataMutation.error) ? (
          <p className="form-error" role="alert">
            {extractErrorMessage(metadataMutation.error)}
          </p>
        ) : null}
      </form>
    </section>
  );
}
