import { describe, it, expect } from "vitest";
import { z } from "zod";
import {
  ProgramShowResponseSchema,
  ProgramsListResponseSchema,
  ProgramCommitShowResponseSchema,
  ProgramCommitsListResponseSchema,
} from "@/lib/types/programSchema";
import programShowFixture from "@/test/fixtures/programs/show.public.json";
import programsOwnFixture from "@/test/fixtures/programs/index.own.json";
import programsUserPublicFixture from "@/test/fixtures/programs/index.user-public.json";
import programCommitShowFixture from "@/test/fixtures/programs/commit.show.json";
import programCommitsListFixture from "@/test/fixtures/programs/commits.list.json";
import fullSplitCommitShowFixture from "@/test/fixtures/programs/full-split.commit.show.json";

/**
 * Phase A Phase 7 — fixture-parse canaries for the program endpoints.
 * Pins the commit list/show split: list items omit `days` (gated on
 * relationLoaded in the resource), show responses require it.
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

describe("programSchema — captured fixture canaries", () => {
  it("ProgramShowResponseSchema parses /users/:u/programs/:slug", () => {
    const parsed = parse(
      ProgramShowResponseSchema,
      programShowFixture,
      "/users/fixture_alice/programs/ppl-split"
    );
    expect(parsed.data.slug).toBeDefined();
    expect(typeof parsed.data.is_library).toBe("boolean");
  });

  it("ProgramsListResponseSchema parses authed /programs", () => {
    const parsed = parse(
      ProgramsListResponseSchema,
      programsOwnFixture,
      "/programs (own)"
    );
    expect(parsed.data.length).toBeGreaterThan(0);
    expect(typeof parsed.current_page).toBe("number");
  });

  it("ProgramsListResponseSchema parses public /users/:u/programs", () => {
    const parsed = parse(
      ProgramsListResponseSchema,
      programsUserPublicFixture,
      "/users/fixture_alice/programs (public)"
    );
    expect(parsed.data.length).toBeGreaterThan(0);
  });

  it("ProgramCommitShowResponseSchema parses show (with days)", () => {
    const parsed = parse(
      ProgramCommitShowResponseSchema,
      programCommitShowFixture,
      "/users/fixture_alice/programs/ppl-split/commits/:id"
    );
    expect(Array.isArray(parsed.data.days)).toBe(true);
    expect(parsed.data.days.length).toBeGreaterThan(0);
  });

  it("ProgramCommitsListResponseSchema parses list (no days)", () => {
    const parsed = parse(
      ProgramCommitsListResponseSchema,
      programCommitsListFixture,
      "/users/fixture_alice/programs/ppl-split/commits"
    );
    expect(parsed.data.length).toBeGreaterThan(0);
    // Controller does NOT eager-load `days` on index → list schema
    // (`ProgramCommitListItemSchema.omit({days})`) pins the absence.
    expect((parsed.data[0] as unknown as { days?: unknown }).days).toBeUndefined();
    expect(typeof parsed.data[0].hash).toBe("string");
  });

  // Phase 3 (RT-02) — 7-day program with 2 rest days. Prior fixture
  // only had 2 days total (1 workout + 1 rest). A regression that
  // drops the `days[*]` eager-load ordering or silently loses entries
  // beyond day index 2 would fail this canary.
  it("ProgramCommitShowResponseSchema pins a 7-day / 2-rest program", () => {
    const parsed = parse(
      ProgramCommitShowResponseSchema,
      fullSplitCommitShowFixture,
      "/users/fixture_alice/programs/full-split-program/commits/:id"
    );
    expect(parsed.data.days.length).toBe(7);
    const restDays = parsed.data.days.filter((d) => d.is_rest_day);
    expect(restDays.length).toBe(2);
    // Day indices are 0..6.
    const indices = parsed.data.days.map((d) => d.day_index).sort((a, b) => a - b);
    expect(indices).toEqual([0, 1, 2, 3, 4, 5, 6]);
  });
});
