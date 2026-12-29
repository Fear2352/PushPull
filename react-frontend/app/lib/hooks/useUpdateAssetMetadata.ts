"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { updateBundleMetadata } from "@/lib/api/bundles";
import { updateExerciseMetadata } from "@/lib/api/exercises";
import { updateProgramMetadata } from "@/lib/api/programs";
import { updateWorkoutMetadata } from "@/lib/api/workouts";

/**
 * Shared metadata-PATCH mutation hook for the four asset types
 * (workout / program / bundle / exercise). Today the only call site
 * passes `is_library: boolean` to drive Phase 51's "Show in library" /
 * "Hide from library" toggles, but the payload shape mirrors the
 * backend `MetadataUpdateRequest` so future phases can add
 * `name` / `visibility_type_id` toggles without re-plumbing.
 *
 * On success we invalidate:
 *   - `["library"]` — every paginated library variant (covers both
 *     visible-tab and hidden-tab queries via React Query's prefix-match).
 *   - `["{type}", username, slug]` — the per-asset detail query so the
 *     just-updated row reflects the new `is_library` flag immediately.
 *
 * The toast text is caller-supplied — different surfaces want different
 * copy ("Asset added to your library" vs "Hidden from library" etc.).
 */

export type AssetTypeKey = "workout" | "program" | "bundle" | "exercise";

export interface UpdateAssetMetadataVariables {
  type: AssetTypeKey;
  username: string;
  slug: string;
  data: {
    name?: string;
    visibility_type_id?: number;
    is_library?: boolean;
  };
  /** Toast copy displayed on success. Caller decides phrasing. */
  successMessage?: string;
}

const DETAIL_QUERY_KIND: Record<AssetTypeKey, string> = {
  workout: "workout",
  program: "program",
  bundle: "bundle",
  exercise: "exercise",
};

export function useUpdateAssetMetadata() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (vars: UpdateAssetMetadataVariables) => {
      switch (vars.type) {
        case "workout":
          return updateWorkoutMetadata(vars.username, vars.slug, vars.data);
        case "program":
          return updateProgramMetadata(vars.username, vars.slug, vars.data);
        case "bundle":
          return updateBundleMetadata(vars.username, vars.slug, vars.data);
        case "exercise":
          return updateExerciseMetadata(vars.username, vars.slug, vars.data);
      }
    },
    onSuccess: (_data, vars) => {
      if (vars.successMessage) {
        toast.success(vars.successMessage);
      }
      // Invalidate every library variant (visible + hidden + filter
      // permutations) by prefix-match on the bare `["library"]` key.
      queryClient.invalidateQueries({ queryKey: ["library"] });
      // Per-asset detail query — kind keys are `["workout", username,
      // slug]` etc. (see `WorkoutDetailClient.tsx:91` and siblings).
      queryClient.invalidateQueries({
        queryKey: [DETAIL_QUERY_KIND[vars.type], vars.username, vars.slug],
      });
    },
  });
}
