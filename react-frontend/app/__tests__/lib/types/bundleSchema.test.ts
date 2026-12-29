import { describe, it, expect } from "vitest";
import { z } from "zod";
import {
  ExerciseBundleShowResponseSchema,
  ExerciseBundlesListResponseSchema,
  ExerciseBundleCommitShowResponseSchema,
  ExerciseBundleCommitsListResponseSchema,
} from "@/lib/types/bundleSchema";
import bundleShowFixture from "@/test/fixtures/bundles/show.public.json";
import bundlesOwnFixture from "@/test/fixtures/bundles/index.own.json";
import bundlesUserPublicFixture from "@/test/fixtures/bundles/index.user-public.json";
import bundleCommitShowFixture from "@/test/fixtures/bundles/commit.show.json";
import bundleCommitsListFixture from "@/test/fixtures/bundles/commits.list.json";
import fullPushBundleCommitsListFixture from "@/test/fixtures/bundles/full-push-bundle.commits.list.json";
import fullPushBundleMergeCommitFixture from "@/test/fixtures/bundles/full-push-bundle.merge-commit.show.json";

/**
 * Phase A Phase 7 — fixture-parse canaries for the bundle endpoints.
 * Pins the commit list/show split introduced in this phase: list items
 * omit `exercises` (gated on `relationLoaded` in the resource) and show
 * responses require it (the controller eager-loads the exercise
 * snapshots).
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

describe("bundleSchema — captured fixture canaries", () => {
  it("ExerciseBundleShowResponseSchema parses /users/:u/exercise-bundles/:slug", () => {
    const parsed = parse(
      ExerciseBundleShowResponseSchema,
      bundleShowFixture,
      "/users/fixture_alice/exercise-bundles/push-exercises"
    );
    expect(parsed.data.slug).toBeDefined();
    expect(typeof parsed.data.is_library).toBe("boolean");
  });

  it("ExerciseBundlesListResponseSchema parses authed /exercise-bundles", () => {
    const parsed = parse(
      ExerciseBundlesListResponseSchema,
      bundlesOwnFixture,
      "/exercise-bundles (own)"
    );
    expect(parsed.data.length).toBeGreaterThan(0);
    expect(typeof parsed.current_page).toBe("number");
    expect(typeof parsed.last_page).toBe("number");
  });

  it("ExerciseBundlesListResponseSchema parses public /users/:u/exercise-bundles", () => {
    const parsed = parse(
      ExerciseBundlesListResponseSchema,
      bundlesUserPublicFixture,
      "/users/fixture_alice/exercise-bundles (public)"
    );
    expect(parsed.data.length).toBeGreaterThan(0);
  });

  it("ExerciseBundleCommitShowResponseSchema parses show (with exercises)", () => {
    const parsed = parse(
      ExerciseBundleCommitShowResponseSchema,
      bundleCommitShowFixture,
      "/users/fixture_alice/exercise-bundles/push-exercises/commits/:id"
    );
    expect(Array.isArray(parsed.data.exercises)).toBe(true);
    expect(parsed.data.exercises.length).toBeGreaterThan(0);
    expect(parsed.data.exercises[0].uuid).toBeDefined();
  });


  it("ExerciseBundleCommitsListResponseSchema parses list (no exercises)", () => {
    const parsed = parse(
      ExerciseBundleCommitsListResponseSchema,
      bundleCommitsListFixture,
      "/users/fixture_alice/exercise-bundles/push-exercises/commits"
    );
    expect(parsed.data.length).toBeGreaterThan(0);
    // Controller does NOT eager-load `exercises` on index, so the
    // resource omits it via `$this->when(relationLoaded(...))`. The
    // list schema (`ExerciseBundleCommitListItemSchema.omit({exercises})`)
    // pins that absence.
    expect((parsed.data[0] as unknown as { exercises?: unknown }).exercises).toBeUndefined();
    expect(typeof parsed.data[0].hash).toBe("string");
  });

  // Phase 3 (RT-02) — multi-commit divergent ancestry (3 commits + merge).
  it("ExerciseBundleCommitsListResponseSchema parses 3-commit full-push-bundle list", () => {
    const parsed = parse(
      ExerciseBundleCommitsListResponseSchema,
      fullPushBundleCommitsListFixture,
      "/users/fixture_alice/exercise-bundles/full-push-bundle/commits"
    );
    // 4 commits: root + 2 children + 1 merge.
    expect(parsed.data.length).toBe(4);
    // At least one row carries a non-null `merge_parent_commit_id`.
    const mergeRow = parsed.data.find(
      (c) => c.merge_parent_commit_id !== null,
    );
    expect(mergeRow).toBeDefined();
  });

  // Phase 3 (RT-02) — merge-commit shape. Previously no fixture had
  // `merge_parent_commit_id != null`, so the dual-parent path was
  // unpinned. A regression that drops the field on the show resource
  // would fail this canary.
  it("ExerciseBundleCommitShowResponseSchema pins the merge-commit dual-parent shape", () => {
    const parsed = parse(
      ExerciseBundleCommitShowResponseSchema,
      fullPushBundleMergeCommitFixture,
      "/users/fixture_alice/exercise-bundles/full-push-bundle/commits/<merge>",
    );
    expect(parsed.data.parent_commit_id).not.toBeNull();
    expect(parsed.data.merge_parent_commit_id).not.toBeNull();
    // Merge commit still carries the full exercise snapshot list.
    expect(parsed.data.exercises.length).toBeGreaterThanOrEqual(4);
  });
});
