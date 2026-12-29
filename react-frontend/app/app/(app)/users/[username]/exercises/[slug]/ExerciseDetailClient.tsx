"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import axios from "axios";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import {
  Download,
  Dumbbell,
  Edit,
  Eye,
  EyeOff,
  GitFork,
  Trash2,
} from "lucide-react";
import { PageHeader } from "@/components/ui/PageHeader";
import { BackLink } from "@/components/ui/BackLink";
import { StarButton } from "@/components/assets/StarButton";
import { ShareButton } from "@/components/assets/ShareButton";
import { ForkNameDialog } from "@/components/assets/ForkNameDialog";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { RepoSlugHeader } from "@/components/vcs/RepoSlugHeader";
import { RepoAboutCard } from "@/components/vcs/RepoAboutCard";
import { OverflowMenu } from "@/components/vcs/OverflowMenu";
import {
  deleteExercise,
  forkExercise,
  getExercise,
} from "@/lib/api/exercises";
import { downloadExerciseExport } from "@/lib/api/exports";
import { extractErrorMessage, newIdempotencyKey } from "@/lib/api/apiConfig";
import { useAuth } from "@/lib/context/AuthContext";
import { useUpdateAssetMetadata } from "@/lib/hooks/useUpdateAssetMetadata";
import { STALE_TIMES } from "@/lib/queryClient";
import { repoUrl, repoEditUrl } from "@/lib/urls/repoUrls";
import type { ApiError, Exercise, ValidationErrors } from "@/lib/types";

export default function ExerciseDetailClient({
  username,
  slug,
}: {
  username: string;
  slug: string;
}) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const { user } = useAuth();
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [forkDialogOpen, setForkDialogOpen] = useState(false);
  const [forkFieldError, setForkFieldError] = useState<string | undefined>(
    undefined
  );

  const queryKey = ["exercise", username, slug] as const;

  const query = useQuery({
    queryKey,
    queryFn: () => getExercise(username, slug).then((res) => res.data.data),
    staleTime: STALE_TIMES.library,
    retry: (failureCount, error) => {
      // Don't retry 404s — private/missing exercise should fall through to
      // the 404 UI immediately. Other transient failures retry once.
      if (axios.isAxiosError(error) && error.response?.status === 404) {
        return false;
      }
      return failureCount < 1;
    },
  });

  // Conditional second fetch for the forked-origin metadata. We can only
  // fetch it once we know the origin's owner + slug, which we don't have
  // until the main query resolves. `forked_origin_id` is still shipped for
  // presence detection but is no longer sufficient to build a URL.
  const exerciseData = query.data;
  const originOwner = exerciseData?.forked_origin?.creator?.username ?? null;
  const originSlug = exerciseData?.forked_origin?.slug ?? null;
  const originName = exerciseData?.forked_origin?.name ?? null;

  const forkMutation = useMutation({
    mutationFn: (vars: { name?: string; idempotencyKey: string }) =>
      forkExercise(
        username,
        slug,
        vars.name ? { name: vars.name } : undefined,
        vars.idempotencyKey
      ).then((res) => res.data.data),
    onSuccess: (forked: Exercise) => {
      queryClient.invalidateQueries({ queryKey: ["exercises", "library"] });
      setForkDialogOpen(false);
      setForkFieldError(undefined);
      toast.success("Exercise forked");
      router.push(repoUrl("exercises", forked.creator.username, forked.slug));
    },
    onError: (error: unknown) => {
      // 422 with a `name` error is a slug collision — open the name dialog
      // so the user can retry with a different name. Any other error falls
      // through to the global MutationCache toast.
      if (axios.isAxiosError(error)) {
        const status = error.response?.status;
        const data = error.response?.data as ApiError | undefined;
        if (status === 422 && data?.errors) {
          const errors = data.errors as ValidationErrors;
          if (errors.name?.[0]) {
            setForkFieldError(errors.name[0]);
            setForkDialogOpen(true);
          }
        }
      }
    },
  });

  const deleteMutation = useMutation({
    mutationFn: () => deleteExercise(username, slug),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["exercises", "library"] });
      queryClient.removeQueries({ queryKey });
      toast.success("Exercise deleted");
      router.push("/library?types=exercise");
    },
    onError: (error: unknown) => {
      // 409 = referenced by a workout — show a toast with the API message
      // (the global MutationCache will already toast for 4xx; here we let
      // it through). Close the confirm dialog so the user can react.
      if (axios.isAxiosError(error)) {
        const status = error.response?.status;
        if (status === 409) {
          const data = error.response?.data as ApiError | undefined;
          if (!data?.message) {
            toast.error(
              "This exercise is referenced by a workout and cannot be deleted."
            );
          }
        }
      }
      setConfirmDelete(false);
    },
  });

  // Phase 51 — Show / Hide in library (MT-164). Shared metadata mutation.
  const metadataMutation = useUpdateAssetMetadata();

  if (query.isLoading) {
    return (
      <section className="app-page exercise-detail">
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
        <section className="app-page exercise-detail">
          <BackLink href="/library?types=exercise" label="library" />
          <PageHeader title="Not found" />
          <div className="library-error" role="alert">
            This exercise doesn&apos;t exist or you don&apos;t have access to it.
          </div>
        </section>
      );
    }
    return (
      <section className="app-page exercise-detail">
        <div className="library-error" role="alert">
          Couldn&apos;t load this exercise. Please try again.
        </div>
      </section>
    );
  }

  const exercise = query.data;
  if (!exercise) return null;

  const isCreator = user?.id === exercise.creator.id;
  const canFork = user !== null && !isCreator;
  const canShare =
    exercise.visibility === "public" || exercise.visibility === "unlisted";
  const detailUrl = repoUrl("exercises", username, slug);
  const shareUrl =
    typeof window !== "undefined"
      ? `${window.location.origin}${detailUrl}`
      : "";

  const handleFork = () => {
    if (forkMutation.isPending) return;
    setForkFieldError(undefined);
    forkMutation.mutate({ idempotencyKey: newIdempotencyKey() });
  };

  const handleForkDialogConfirm = (newName: string) => {
    if (forkMutation.isPending) return;
    setForkFieldError(undefined);
    forkMutation.mutate({
      name: newName,
      idempotencyKey: newIdempotencyKey(),
    });
  };

  const handleDelete = () => {
    if (deleteMutation.isPending) return;
    deleteMutation.mutate();
  };

  const handleExport = async () => {
    if (exporting) return;
    setExporting(true);
    try {
      await downloadExerciseExport(username, slug);
      toast.success("Export downloaded");
    } catch (error) {
      toast.error(extractErrorMessage(error));
    } finally {
      setExporting(false);
    }
  };

  return (
    <section className="app-page exercise-detail">
      <RepoSlugHeader
        backHref="/library?types=exercise"
        backLabel="library"
        icon={<Dumbbell size={20} aria-hidden="true" />}
        name={exercise.name}
        username={exercise.creator.username}
        visibility={exercise.visibility}
        isForked={exercise.is_forked}
        forkedOrigin={
          exercise.is_forked && originOwner && originSlug && originName
            ? {
                url: repoUrl("exercises", originOwner, originSlug),
                creatorUsername: originOwner,
                name: originName,
              }
            : null
        }
        description={exercise.description}
        primaryActions={
          <>
            {user ? (
              <StarButton
                assetType="exercise"
                ownerUsername={exercise.creator.username}
                assetSlug={exercise.slug}
                isStarred={exercise.is_starred ?? false}
                starsCount={exercise.stars_count}
                queryKey={queryKey}
                size="md"
              />
            ) : null}
            {canShare ? (
              <ShareButton url={shareUrl} visibility={exercise.visibility} />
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
              ...(isCreator
                ? [
                    {
                      key: "edit",
                      label: "Edit",
                      icon: <Edit size={14} aria-hidden="true" />,
                      href: repoEditUrl("exercises", username, slug),
                    },
                    {
                      key: "library-toggle",
                      label: exercise.is_library
                        ? metadataMutation.isPending
                          ? "Hiding..."
                          : "Hide from library"
                        : metadataMutation.isPending
                          ? "Showing..."
                          : "Show in library",
                      icon: exercise.is_library ? (
                        <EyeOff size={14} aria-hidden="true" />
                      ) : (
                        <Eye size={14} aria-hidden="true" />
                      ),
                      onClick: () => {
                        if (metadataMutation.isPending) return;
                        const nextIsLibrary = !exercise.is_library;
                        metadataMutation.mutate({
                          type: "exercise",
                          username,
                          slug: exercise.slug,
                          data: { is_library: nextIsLibrary },
                          successMessage: nextIsLibrary
                            ? "Asset added to your library"
                            : "Asset hidden from library",
                        });
                      },
                      disabled: metadataMutation.isPending,
                    },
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
      />

      <div className="exercise-detail-section">
        <h2 className="exercise-detail-section-title">Muscles</h2>
        {exercise.muscles.length === 0 ? (
          <p className="muscle-selector-empty">
            No muscles assigned to this exercise.
          </p>
        ) : (
          <div className="exercise-muscles-list">
            {exercise.muscles.map((m) => (
              <span
                key={`${m.muscle_id}-${m.category_id}`}
                className="exercise-muscle-chip"
              >
                {m.muscle_name}
                {m.muscle_group_name ? (
                  <span className="exercise-muscle-chip-group">
                    {m.muscle_group_name}
                  </span>
                ) : null}
                <span
                  className="exercise-muscle-chip-cat"
                  data-cat={m.category_name.toLowerCase()}
                >
                  {m.category_name}
                </span>
              </span>
            ))}
          </div>
        )}
      </div>

      <RepoAboutCard
        description={exercise.description}
        starsCount={exercise.stars_count}
        forksCount={exercise.forks_count}
      />

      {confirmDelete ? (
        <ConfirmDialog
          title="Delete exercise?"
          message="This cannot be undone. The exercise will be removed from your library."
          confirmLabel={deleteMutation.isPending ? "Deleting..." : "Delete"}
          confirmDisabled={deleteMutation.isPending}
          variant="danger"
          onConfirm={handleDelete}
          onCancel={() => setConfirmDelete(false)}
        />
      ) : null}

      <ForkNameDialog
        isOpen={forkDialogOpen}
        originName={exercise.name}
        originKind="exercises"
        isSubmitting={forkMutation.isPending}
        fieldError={forkFieldError}
        onConfirm={handleForkDialogConfirm}
        onCancel={() => {
          if (forkMutation.isPending) return;
          setForkDialogOpen(false);
          setForkFieldError(undefined);
        }}
      />
    </section>
  );
}
