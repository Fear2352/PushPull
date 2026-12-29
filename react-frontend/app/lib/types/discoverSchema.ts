import { z } from "zod";
import { ExerciseSchema } from "./exerciseSchema";
import { ExerciseBundleSchema } from "./bundleSchema";
import { WorkoutSchema } from "./workoutSchema";
import { ProgramSchema } from "./programSchema";

/**
 * Zod canaries for the `/discover` bespoke envelope.
 *
 * Backend source of truth:
 *   - `App\Services\Discover\DiscoverResponse::jsonSerialize()`
 *     → `{data, next_cursor, has_more, types_included, warnings}`.
 *   - `App\Services\Discover\DiscoverService::serializeItems()`
 *     → `{type, data}` discriminated union where `type` is the short
 *     discriminator (`exercise`, `bundle`, `workout`, `program`).
 *
 * Pinned on the backend side by
 * `tests/Feature/ApiEnvelopeContractTest::test_discover_bespoke_envelope_*`
 * and on the frontend side by
 * `__tests__/lib/types/discoverSchema.test.ts` parsing the captured
 * fixtures in `test/fixtures/discover/*.json`.
 *
 * Reaudit Testing Infra Phase 2.3 (RT-14) — prior to this pass the
 * shape was only asserted inline in `DiscoverTest.php`; no frontend
 * canary, no captured fixtures, no central reference.
 *
 * TS interfaces for the same shape live in `lib/types/discover.ts`
 * (predates this file). We keep both — interfaces are what
 * `DiscoverClient` reads; schemas are what `parseResponse` validates.
 */

export const DiscoverItemSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("exercise"), data: ExerciseSchema }),
  z.object({ type: z.literal("bundle"), data: ExerciseBundleSchema }),
  z.object({ type: z.literal("workout"), data: WorkoutSchema }),
  z.object({ type: z.literal("program"), data: ProgramSchema }),
]);

export type DiscoverItemParsed = z.infer<typeof DiscoverItemSchema>;

export const DiscoverResponseSchema = z.object({
  data: z.array(DiscoverItemSchema),
  next_cursor: z.string().nullable(),
  has_more: z.boolean(),
  types_included: z.array(z.enum(["exercise", "bundle", "workout", "program"])),
  warnings: z.array(z.string()),
});

export type DiscoverResponseParsed = z.infer<typeof DiscoverResponseSchema>;
