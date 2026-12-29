import { describe, it, expect } from "vitest";
import { z } from "zod";
import {
  UserActiveProgramSchema,
  UserActiveProgramShowResponseSchema,
  TodayWorkoutResponseSchema,
  ScheduleResponseSchema,
} from "@/lib/types/activeProgramSchema";
import { PaginatedResponseSchema } from "@/lib/types/sharedSchema";
import activeProgramsIndexFixture from "@/test/fixtures/active-programs/index.json";
import activeProgramShowFixture from "@/test/fixtures/active-programs/show.json";
import todayFixture from "@/test/fixtures/active-programs/today.with-workout.json";
import todayPopulatedFixture from "@/test/fixtures/active-programs/today.populated.json";
import scheduleFixture from "@/test/fixtures/active-programs/schedule.json";

/**
 * Phase A Phase 7 — fixture-parse canaries for the active-program
 * endpoints. `/active-programs` index was the flagship failure mode of
 * the 2026-04-17 drift — `data: []` failed the old schema and every
 * list page went blank — so the canary suite pins this envelope first.
 */
function parse<S extends z.ZodTypeAny>(schema: S, data: unknown, label: string): z.infer<S> {
  const result = schema.safeParse(data);
  if (!result.success) {
    throw new Error(
      `Fixture failed schema validation (${label}):\n` +
        JSON.stringify(result.error.issues, null, 2)
    );
  }
  return result.data;
}

describe("activeProgramSchema — captured fixture canaries", () => {
  it("PaginatedResponseSchema(UserActiveProgramSchema) parses /active-programs", () => {
    const Schema = PaginatedResponseSchema(UserActiveProgramSchema);
    const parsed = parse(
      Schema,
      activeProgramsIndexFixture,
      "/active-programs"
    );
    expect(Array.isArray(parsed.data)).toBe(true);
    expect(typeof parsed.current_page).toBe("number");
    expect(typeof parsed.last_page).toBe("number");
  });

  it("UserActiveProgramShowResponseSchema parses /active-programs/:id", () => {
    const parsed = parse(
      UserActiveProgramShowResponseSchema,
      activeProgramShowFixture,
      "/active-programs/:id"
    );
    expect(typeof parsed.data.id).toBe("number");
    expect(typeof parsed.data.total_days).toBe("number");
  });

  it("TodayWorkoutResponseSchema parses /active-programs/:id/today", () => {
    const parsed = parse(
      TodayWorkoutResponseSchema,
      todayFixture,
      "/active-programs/:id/today"
    );
    expect(typeof parsed.date).toBe("string");
  });

  /**
   * MT-189 contract canary — the populated today payload (non-rest-day
   * with items) must expose `workout_slug` + `workout_creator.username`
   * so `LogWorkoutDialog::TodayRow` can build a real
   * `/log/new?...&owner=&slug=` URL. The other today canary above is a
   * rest-day with empty items, so the embed shape was never tested at
   * the schema level. This fixture sits alongside the backend fence in
   * `test_today_workout_commit_embed_includes_owner_username_and_slug`.
   */
  it("TodayWorkoutResponseSchema accepts a populated workout_commit embed (MT-189)", () => {
    const parsed = parse(
      TodayWorkoutResponseSchema,
      todayPopulatedFixture,
      "/active-programs/:id/today (populated)"
    );
    if (!("items" in parsed)) {
      throw new Error("populated fixture must hit the day-index variant");
    }
    expect(parsed.items.length).toBeGreaterThan(0);
    const embed = parsed.items[0].workout_commit;
    if (!embed) {
      throw new Error("populated fixture must carry a workout_commit");
    }
    expect(typeof embed.workout_slug).toBe("string");
    expect(embed.workout_slug).not.toBe("");
    expect(embed.workout_creator).not.toBeNull();
    expect(typeof embed.workout_creator?.username).toBe("string");
    expect(embed.workout_creator?.username).not.toBe("");
  });

  it("ScheduleResponseSchema parses /active-programs/:id/schedule", () => {
    const parsed = parse(
      ScheduleResponseSchema,
      scheduleFixture,
      "/active-programs/:id/schedule"
    );
    expect(Array.isArray(parsed.data)).toBe(true);
  });
});
