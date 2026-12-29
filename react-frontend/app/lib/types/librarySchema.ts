import { z } from "zod";
import { ExerciseSchema, type Exercise } from "./exerciseSchema";
import { ExerciseBundleSchema } from "./bundleSchema";
import { WorkoutSchema } from "./workoutSchema";
import { ProgramSchema } from "./programSchema";
import { PaginatedResponseSchema } from "./sharedSchema";
import type {
  ExerciseBundle,
  Workout,
  Program,
} from "@/lib/types";

/**
 * Zod canaries for `GET /library` — the unified authed library feed
 * introduced by the 2026-04-24 library + filter rework (Phase A).
 *
 * Backend source of truth:
 *   - `App\Http\Controllers\UserLibraryController@index`
 *     → `App\Services\UserLibrary\UserLibraryService::library()`
 *     → returns `UserLibraryItemResource::collection(LengthAwarePaginator)`
 *     → serialises to the canonical `{data, links, meta}` paginator
 *       envelope with each row shaped as `{type, data}`.
 *   - Per-item shape matches `/discover`'s discriminated union
 *     (`{type: 'exercise'|'bundle'|'workout'|'program', data}`) so
 *     the frontend can reuse type-narrowing helpers across both
 *     feeds.
 *
 * Pinned on the backend side by
 * `tests/Feature/UserLibrary/UserLibraryIndexTest.php` +
 * `tests/Feature/PaginatedEnvelopeContractTest.php` (the `/library`
 * canary).
 */

export const LibraryItemSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("exercise"), data: ExerciseSchema }),
  z.object({ type: z.literal("bundle"), data: ExerciseBundleSchema }),
  z.object({ type: z.literal("workout"), data: WorkoutSchema }),
  z.object({ type: z.literal("program"), data: ProgramSchema }),
]);

export type LibraryItem =
  | { type: "exercise"; data: Exercise }
  | { type: "bundle"; data: ExerciseBundle }
  | { type: "workout"; data: Workout }
  | { type: "program"; data: Program };

export const PaginatedLibraryResponseSchema =
  PaginatedResponseSchema(LibraryItemSchema);
