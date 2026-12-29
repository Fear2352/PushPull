import apiClient from "./apiConfig";

/**
 * Browser-side helper that fetches a JSON export endpoint as a `Blob` and
 * triggers a download via a temporary `<a download>` element. The object
 * URL is revoked after the click so we don't leak memory.
 *
 * The `url` argument is the API path RELATIVE to `apiClient.baseURL` (e.g.
 * `"/users/alice/exercises/push-up/export"`). The `filename` argument is
 * the name the user sees in their downloads folder. Callers are expected
 * to construct both — see the per-asset helpers below for the canonical
 * formats.
 *
 * Errors propagate to the caller so the UI can render a toast or inline
 * message. The global axios interceptors still handle 401 (clear auth +
 * redirect) and the global `MutationCache` is bypassed because this is a
 * direct `query` call, not a `useMutation`. Callers should wrap the call
 * in their own try/catch and toast on failure.
 */
export async function downloadExport(
  url: string,
  filename: string,
  params?: Record<string, string | number | undefined>
): Promise<void> {
  const response = await apiClient.get<Blob>(url, {
    responseType: "blob",
    params,
  });

  // SSR guard — this helper is browser-only by design (it touches the DOM
  // and `URL.createObjectURL`). The components that call it are all client
  // components inside event handlers, so this branch is defensive only.
  if (typeof window === "undefined" || typeof document === "undefined") {
    return;
  }

  const objectUrl = URL.createObjectURL(response.data);
  const anchor = document.createElement("a");
  anchor.href = objectUrl;
  anchor.download = filename;
  // Some browsers (Safari) require the anchor to be in the document tree
  // for the synthetic click to trigger a download instead of navigating.
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  URL.revokeObjectURL(objectUrl);
}

/**
 * Builds the canonical filename for an export download. Stable, slugged,
 * and includes the asset slug so two exports of the same kind don't
 * clash. Pure helper exported for unit testing.
 */
export function buildExportFilename(
  kind: "exercise" | "bundle" | "workout" | "program" | "logs",
  identifier: number | string,
  commitHash?: string | null
): string {
  const safe = String(identifier).replace(/[^A-Za-z0-9_-]/g, "_");
  if (commitHash) {
    const safeHash = commitHash.replace(/[^A-Za-z0-9]/g, "").slice(0, 7);
    return `${kind}-${safe}-${safeHash}.json`;
  }
  return `${kind}-${safe}.json`;
}

// ── Per-asset helpers ───────────────────────────────────────────────
//
// Thin wrappers around `downloadExport` that build the URL and the
// filename for each asset type. Components import these directly so the
// call site stays one line.
//
// Repo slug rework: every asset export is now nested under
// `/users/{user:username}/{type}/{slug}/export`. Callers pass the repo
// owner's username and the asset's slug; the filename uses the slug as
// its human-readable identifier.

export const downloadExerciseExport = (username: string, slug: string) =>
  downloadExport(
    `/users/${encodeURIComponent(username)}/exercises/${encodeURIComponent(slug)}/export`,
    buildExportFilename("exercise", slug)
  );

export const downloadBundleExport = (
  username: string,
  slug: string,
  commitId?: number,
  commitHash?: string | null
) =>
  downloadExport(
    `/users/${encodeURIComponent(username)}/exercise-bundles/${encodeURIComponent(slug)}/export`,
    buildExportFilename("bundle", slug, commitHash),
    commitId !== undefined ? { commit_id: commitId } : undefined
  );

export const downloadWorkoutExport = (
  username: string,
  slug: string,
  commitId?: number,
  commitHash?: string | null
) =>
  downloadExport(
    `/users/${encodeURIComponent(username)}/workouts/${encodeURIComponent(slug)}/export`,
    buildExportFilename("workout", slug, commitHash),
    commitId !== undefined ? { commit_id: commitId } : undefined
  );

export const downloadProgramExport = (
  username: string,
  slug: string,
  commitId?: number,
  commitHash?: string | null
) =>
  downloadExport(
    `/users/${encodeURIComponent(username)}/programs/${encodeURIComponent(slug)}/export`,
    buildExportFilename("program", slug, commitHash),
    commitId !== undefined ? { commit_id: commitId } : undefined
  );

export const downloadLogExport = (params: { from: string; to: string }) =>
  downloadExport(
    "/workout-logs/export",
    `workout-logs-${params.from}_${params.to}.json`,
    params
  );
