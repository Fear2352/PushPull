import { describe, it, expect } from "vitest";
import { z } from "zod";
import {
  WorkoutLogShowResponseSchema,
  WorkoutLogsListResponseSchema,
  CalendarResponseSchema,
} from "@/lib/types/logSchema";
import logShowFixture from "@/test/fixtures/logs/show.json";
import logsIndexFixture from "@/test/fixtures/logs/index.json";
import calendarFixture from "@/test/fixtures/logs/calendar.json";

/**
 * Phase A Phase 7 — fixture-parse canaries for the workout-log endpoints.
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

describe("logSchema — captured fixture canaries", () => {
  it("WorkoutLogShowResponseSchema parses /workout-logs/:id", () => {
    const parsed = parse(
      WorkoutLogShowResponseSchema,
      logShowFixture,
      "/workout-logs/:id"
    );
    expect(typeof parsed.data.id).toBe("number");
  });

  it("WorkoutLogsListResponseSchema parses /workout-logs", () => {
    const parsed = parse(
      WorkoutLogsListResponseSchema,
      logsIndexFixture,
      "/workout-logs"
    );
    expect(Array.isArray(parsed.data)).toBe(true);
    expect(typeof parsed.current_page).toBe("number");
    expect(typeof parsed.last_page).toBe("number");
  });

  it("CalendarResponseSchema parses /workout-logs/calendar", () => {
    const parsed = parse(
      CalendarResponseSchema,
      calendarFixture,
      "/workout-logs/calendar"
    );
    expect(Array.isArray(parsed.data)).toBe(true);
  });
});
