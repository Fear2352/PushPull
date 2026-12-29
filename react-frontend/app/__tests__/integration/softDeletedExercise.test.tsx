import { describe, it, expect, afterEach } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";
import { isDeletedExerciseStub } from "@/lib/types/exercise";
import type { Exercise } from "@/lib/types/exercise";

/**
 * Phase 23.10: Soft-deleted exercise display across all rendering contexts.
 *
 * The backend returns soft-deleted exercises as stub objects with null fields
 * (id, name, slug, creator). The frontend detects this via
 * `isDeletedExerciseStub` and renders:
 *   - Muted text "[exercise deleted]" or "[deleted]" suffix
 *   - data-deleted="true" attribute
 *   - No navigation link (would point to /exercises/null)
 *
 * Individual component tests already verify each context:
 *   - WorkoutCommitContent.test.tsx (Audit 13 #20 / Audit 22)
 *   - BundleCommitDiff.test.tsx (Audit 13 #20 / Audit 22)
 *   - ExerciseStatsCard.test.tsx (plan 18.12)
 *
 * This integration test verifies the shared detection logic and the
 * invariants that span all three contexts.
 */

describe("soft-deleted exercise detection — isDeletedExerciseStub", () => {
  afterEach(() => cleanup());

  it("detects a fully null stub (backend soft-delete scenario)", () => {
    const stub = {
      id: null,
      name: null,
      slug: null,
      description: null,
      creator: { id: null, username: null },
    } as unknown as Exercise;
    expect(isDeletedExerciseStub(stub)).toBe(true);
  });

  it("detects null and undefined values (graceful handling)", () => {
    expect(isDeletedExerciseStub(null)).toBe(true);
    expect(isDeletedExerciseStub(undefined)).toBe(true);
  });

  it("detects a partial stub (id present but name null)", () => {
    const stub = {
      id: 42,
      name: null,
      slug: null,
      description: null,
      creator: { id: 1, username: "alice" },
    } as unknown as Exercise;
    expect(isDeletedExerciseStub(stub)).toBe(true);
  });

  it("does NOT flag a valid exercise as deleted", () => {
    const exercise = {
      id: 1,
      name: "Bench Press",
      slug: "bench-press",
      description: "A compound pushing exercise",
      creator: { id: 1, username: "alice" },
      visibility_type_id: 1,
      visibility: "public",
      is_forked: false,
      forked_origin_id: null,
      is_library: true,
      muscles: [],
      stars_count: 0,
      is_starred: false,
      created_at: "2026-04-01T00:00:00Z",
      updated_at: "2026-04-01T00:00:00Z",
    };
    expect(isDeletedExerciseStub(exercise)).toBe(false);
  });
});

describe("soft-deleted exercise rendering invariants", () => {
  afterEach(() => cleanup());

  it("deleted exercises must never render a navigation link", () => {
    // This test verifies the UI contract: when isDeletedExerciseStub is
    // true, the component renders text-only (no <a>). We verify this by
    // rendering a simple component that follows the pattern.
    function TestRenderer({ exercise }: { exercise: Exercise | null | undefined }) {
      const deleted = isDeletedExerciseStub(exercise);
      return (
        <div data-deleted={deleted ? "true" : undefined}>
          {deleted ? (
            <span data-testid="deleted-label">[exercise deleted]</span>
          ) : (
            <a href="/exercises/test" data-testid="link">
              Exercise
            </a>
          )}
        </div>
      );
    }

    render(<TestRenderer exercise={{ id: null, name: null } as unknown as Exercise} />);
    expect(screen.getByTestId("deleted-label")).toBeInTheDocument();
    expect(screen.getByText("[exercise deleted]")).toBeInTheDocument();
    expect(screen.queryByTestId("link")).not.toBeInTheDocument();
  });

  it("non-deleted exercises render a navigation link", () => {
    function TestRenderer({ exercise }: { exercise: Exercise | null | undefined }) {
      const deleted = isDeletedExerciseStub(exercise);
      return (
        <div data-deleted={deleted ? "true" : undefined}>
          {deleted ? (
            <span data-testid="deleted-label">[exercise deleted]</span>
          ) : (
            <a href="/exercises/test" data-testid="link">
              Exercise
            </a>
          )}
        </div>
      );
    }

    render(
      <TestRenderer
        exercise={{
          id: 1,
          name: "Bench",
          slug: "bench",
          creator: { id: 1, username: "alice" },
        } as unknown as Exercise}
      />
    );
    expect(screen.getByTestId("link")).toBeInTheDocument();
    expect(screen.queryByTestId("deleted-label")).not.toBeInTheDocument();
  });
});
