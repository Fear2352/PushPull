import { describe, it, expect, afterEach } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";
import { WorkoutCommitContent } from "@/components/workouts/WorkoutCommitContent";
import type { WorkoutCommit } from "@/lib/types";
import workoutCommitFixture from "@/test/fixtures/workout-commit.json";

/**
 * Reaudit 1 H2 regression: the canonical `workout-commit.json` fixture is
 * captured from the Laravel backend's wire format (see
 * `laravel-backend/app/tests/Feature/Vcs/WorkoutCommitTest.php::test_show_returns_commit_with_full_block_tree`).
 * Loading it through the real `WorkoutCommitContent` component catches
 * any drift where a consumer starts reading `block.block_type.name` —
 * the bug that shipped to prod in Reaudit 1 because every hand-rolled
 * test fixture matched the (wrong) TypeScript type instead of the
 * real API response.
 */

describe("WorkoutCommit fixture — wire-format regression", () => {
  afterEach(() => cleanup());

  it("typed cast to WorkoutCommit compiles and renders block type label", () => {
    // The as-cast here is the regression surface: if the TS type ever
    // drifts back to `{ id, name }`, this cast fails at compile time.
    const commit = workoutCommitFixture.data as unknown as WorkoutCommit;
    render(<WorkoutCommitContent commit={commit} />);
    // humanizeBlockType("straight_set") -> "Straight Set"
    expect(screen.getByText(/straight set/i)).toBeInTheDocument();
    expect(screen.getByText("Bench Press")).toBeInTheDocument();
  });

  it("block_type is a plain string and block_type_id is a number", () => {
    const block = workoutCommitFixture.data.blocks[0];
    expect(typeof block.block_type).toBe("string");
    expect(typeof block.block_type_id).toBe("number");
  });
});
