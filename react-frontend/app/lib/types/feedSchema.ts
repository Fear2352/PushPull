import { z } from "zod";
import { ExerciseSchema } from "./exerciseSchema";
import { ExerciseBundleSchema } from "./bundleSchema";
import { WorkoutSchema } from "./workoutSchema";
import { ProgramSchema } from "./programSchema";

/**
 * `/feed` — the authed activity feed for users the viewer follows.
 *
 * Backend source of truth:
 *   - `App\Http\Controllers\FeedController::index` — cursor-paginated via
 *     `App\Services\Feed\FeedService`.
 *   - Envelope: `{data, next_cursor, has_more}` (flat cursor shape, NOT
 *     the Laravel meta-wrapped cursor paginator).
 *   - Item shape: `{type: "exercise"|"exercise_bundle"|"workout"|"program",
 *     created_at: ISO8601, item: <matching Resource>}`.
 *
 * Pinned on the backend side by
 * `tests/Feature/ApiEnvelopeContractTest.php::test_feed_cursor_envelope_*`
 * and on the frontend side by the captured fixture
 * `test/fixtures/feed/index.json` + the canary in
 * `__tests__/lib/types/feedSchema.test.ts`.
 *
 * Reaudit Testing Infra Phase 2.2 (RT-14) — prior to this pass, `/feed`
 * had NO envelope pin on either side; a refactor that dropped
 * `has_more` or renamed `next_cursor` would have shipped silently.
 */

export const FeedItemSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("exercise"),
    created_at: z.string(),
    item: ExerciseSchema,
  }),
  z.object({
    type: z.literal("exercise_bundle"),
    created_at: z.string(),
    item: ExerciseBundleSchema,
  }),
  z.object({
    type: z.literal("workout"),
    created_at: z.string(),
    item: WorkoutSchema,
  }),
  z.object({
    type: z.literal("program"),
    created_at: z.string(),
    item: ProgramSchema,
  }),
]);

export type FeedItem = z.infer<typeof FeedItemSchema>;

export const FeedResponseSchema = z.object({
  data: z.array(FeedItemSchema),
  next_cursor: z.string().nullable(),
  has_more: z.boolean(),
});

export type FeedResponse = z.infer<typeof FeedResponseSchema>;
