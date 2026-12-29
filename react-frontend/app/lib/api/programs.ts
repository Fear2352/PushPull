import { AxiosError } from "axios";
import apiClient, { idempotentPost, parseResponse } from "./apiConfig";
import {
  ProgramShowResponseSchema,
  ProgramCommitShowResponseSchema,
  ProgramCommitsListResponseSchema,
} from "@/lib/types/programSchema";
import type {
  PaginatedResponse,
  Program,
  ProgramCommit,
  ProgramCommitListItem,
  ProgramDayInput,
  CreateProgramPayload,
  CreateProgramCommitPayload,
  ProgramCommitDiffResponse,
  ProgramMergeConflictResponse,
} from "@/lib/types";

// URL helper — backend + frontend segment match (`programs`).
const programBase = (username: string, slug: string): string =>
  `/users/${encodeURIComponent(username)}/programs/${encodeURIComponent(slug)}`;

// --- Program CRUD ---

export const getProgram = async (username: string, slug: string) => {
  const res = await apiClient.get<{ data: Program }>(
    programBase(username, slug)
  );
  parseResponse(
    ProgramShowResponseSchema,
    res.data,
    "GET /users/:username/programs/:slug"
  );
  return res;
};

/**
 * Create a program with its required initial commit in one atomic call.
 *
 * Backend contract (Option 3): `days` must contain at least one day.
 * Rest days count — a single rest day is a valid initial commit. Empty
 * programs are not allowed. See `StoreProgramRequest` and backend Audit 25.
 *
 * Endpoint: `POST /users/{user:username}/programs`. The username segment
 * is read from `useAuth()` at the call site.
 */
export const createProgram = async (
  username: string,
  data: CreateProgramPayload,
  idempotencyKey?: string
) => {
  const res = await idempotentPost<{ data: Program }>(
    `/users/${encodeURIComponent(username)}/programs`,
    data,
    idempotencyKey
  );
  parseResponse(
    ProgramShowResponseSchema,
    res.data,
    "POST /users/:username/programs"
  );
  return res;
};

/**
 * Description-level update. Owner only.
 * Name, visibility, and is_library live on `updateProgramMetadata`
 * (also owner-only, backed by `PUT /users/{user}/programs/{slug}/metadata`).
 */
export interface UpdateProgramPayload {
  description?: string;
}

export const updateProgram = async (
  username: string,
  slug: string,
  data: UpdateProgramPayload
) => {
  const res = await apiClient.put<{ data: Program }>(
    programBase(username, slug),
    data
  );
  parseResponse(
    ProgramShowResponseSchema,
    res.data,
    "PUT /users/:username/programs/:slug"
  );
  return res;
};

export interface UpdateProgramMetadataPayload {
  name?: string;
  visibility_type_id?: number;
  is_library?: boolean;
}

export const updateProgramMetadata = async (
  username: string,
  slug: string,
  data: UpdateProgramMetadataPayload
) => {
  const res = await apiClient.put<{ data: Program }>(
    `${programBase(username, slug)}/metadata`,
    data
  );
  parseResponse(
    ProgramShowResponseSchema,
    res.data,
    "PUT /users/:username/programs/:slug/metadata"
  );
  return res;
};

export const deleteProgram = (username: string, slug: string) =>
  apiClient.delete(programBase(username, slug));

// --- Fork & Stars ---

export const forkProgram = async (
  username: string,
  slug: string,
  data?: { name?: string },
  idempotencyKey?: string
) => {
  const res = await idempotentPost<{ data: Program }>(
    `${programBase(username, slug)}/fork`,
    data,
    idempotencyKey
  );
  parseResponse(
    ProgramShowResponseSchema,
    res.data,
    "POST /users/:username/programs/:slug/fork"
  );
  return res;
};

export const starProgram = (username: string, slug: string) =>
  apiClient.post(`${programBase(username, slug)}/star`);

export const unstarProgram = (username: string, slug: string) =>
  apiClient.delete(`${programBase(username, slug)}/star`);

// --- Commits ---

export const getProgramCommits = async (
  username: string,
  slug: string,
  params?: { page?: number; per_page?: number }
) => {
  const res = await apiClient.get<PaginatedResponse<ProgramCommitListItem>>(
    `${programBase(username, slug)}/commits`,
    { params }
  );
  res.data = parseResponse(
    ProgramCommitsListResponseSchema,
    res.data,
    "GET /users/:username/programs/:slug/commits"
  );
  return res;
};

/**
 * Create a child commit on an existing program.
 *
 * Backend contract: `parent_commit_id` is required (non-null — root
 * commits are only created via the repo store flow). The `days` array
 * must be non-empty. Days and items with an existing UUID from the
 * parent commit preserve their identity; new items have `uuid: null` (or
 * omitted) and get a fresh server-generated UUID.
 */
export const createProgramCommit = async (
  username: string,
  slug: string,
  data: CreateProgramCommitPayload,
  idempotencyKey?: string
) => {
  const res = await idempotentPost<{ data: ProgramCommit }>(
    `${programBase(username, slug)}/commits`,
    data,
    idempotencyKey
  );
  parseResponse(
    ProgramCommitShowResponseSchema,
    res.data,
    "POST /users/:username/programs/:slug/commits"
  );
  return res;
};

/**
 * Fetch a single program commit. `commitRef` may be the numeric primary
 * key (legacy) OR the 64-hex content hash (MT-67 canonical).
 */
export const getProgramCommit = async (
  username: string,
  slug: string,
  commitRef: number | string
) => {
  const res = await apiClient.get<{ data: ProgramCommit }>(
    `${programBase(username, slug)}/commits/${encodeURIComponent(String(commitRef))}`
  );
  parseResponse(
    ProgramCommitShowResponseSchema,
    res.data,
    "GET /users/:username/programs/:slug/commits/:ref"
  );
  return res;
};

/**
 * Diff two program commits. Response body IS wrapped in a `data:`
 * envelope — the inner body is `ProgramCommitDiffResponse` with
 * separate `days` and `items` sub-sections, each with its own `added /
 * removed / modified / unchanged` arrays. Modified entries carry
 * `{uuid, from, to}`. See `ProgramCommitController::diff`.
 */
export const diffProgramCommits = (
  username: string,
  slug: string,
  commitRef: number | string,
  targetRef: number | string
) =>
  apiClient.get<{ data: ProgramCommitDiffResponse }>(
    `${programBase(username, slug)}/commits/${encodeURIComponent(String(commitRef))}/diff/${encodeURIComponent(String(targetRef))}`
  );

// --- Merge & Squash ---

export const mergeProgram = async (
  username: string,
  slug: string,
  data: { target_commit_id: number; source_commit_id: number; squash?: boolean },
  idempotencyKey?: string
) => {
  const res = await idempotentPost<{ data: ProgramCommit }>(
    `${programBase(username, slug)}/merge`,
    data,
    idempotencyKey
  );
  parseResponse(
    ProgramCommitShowResponseSchema,
    res.data,
    "POST /users/:username/programs/:slug/merge"
  );
  return res;
};

/**
 * Submit resolved conflicts for a program merge. Payload matches
 * `MergeResolveProgramRequest`: `days[]` with every day carrying a stable
 * UUID and an items array (also UUID-carrying). This is the same day
 * tree shape used by the create and commit POSTs, minus the "nullable
 * uuid for new items" affordance — every resolved entry must carry a
 * concrete UUID.
 */
export const mergeProgramResolve = async (
  username: string,
  slug: string,
  data: {
    target_commit_id: number;
    source_commit_id: number;
    days: ProgramDayInput[];
  },
  idempotencyKey?: string
) => {
  const res = await idempotentPost<{ data: ProgramCommit }>(
    `${programBase(username, slug)}/merge/resolve`,
    data,
    idempotencyKey
  );
  parseResponse(
    ProgramCommitShowResponseSchema,
    res.data,
    "POST /users/:username/programs/:slug/merge/resolve"
  );
  return res;
};

/**
 * Extract a structured `ProgramMergeConflictResponse` from a 409 error
 * thrown by `mergeProgram`. Returns null if the error is not a 409 or the
 * body does not match the expected shape. The component-level merge
 * handler uses this to decide whether to render the conflict resolver.
 * Mirrors `extractBundleMergeConflict` and `extractWorkoutMergeConflict`.
 */
export function extractProgramMergeConflict(
  error: unknown
): ProgramMergeConflictResponse | null {
  if (!(error instanceof AxiosError)) return null;
  if (error.response?.status !== 409) return null;

  const body = error.response.data as unknown;
  if (!body || typeof body !== "object") return null;

  const candidate = body as Record<string, unknown>;
  if (
    typeof candidate.target_commit_id !== "number" ||
    typeof candidate.source_commit_id !== "number" ||
    !Array.isArray(candidate.auto_merged) ||
    !Array.isArray(candidate.conflicts)
  ) {
    return null;
  }

  return body as ProgramMergeConflictResponse;
}

export const squashProgram = async (
  username: string,
  slug: string,
  data: { from_commit_id: number; to_commit_id: number }
) => {
  const res = await apiClient.post<{ data: ProgramCommit }>(
    `${programBase(username, slug)}/squash`,
    data
  );
  parseResponse(
    ProgramCommitShowResponseSchema,
    res.data,
    "POST /users/:username/programs/:slug/squash"
  );
  return res;
};

