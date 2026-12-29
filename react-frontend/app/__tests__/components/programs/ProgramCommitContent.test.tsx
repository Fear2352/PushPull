import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { ProgramCommitContent } from "@/components/programs/ProgramCommitContent";
import type { ProgramCommit } from "@/lib/types";

function mkCommit(
  overrides: Partial<ProgramCommit> = {}
): ProgramCommit {
  return {
    id: 1,
    name: "v1",
    message: "Initial commit",
    hash: "abc1234defghi",
    parent_commit_id: null,
    merge_parent_commit_id: null,
    creator: { id: 1, username: "alice" },
    days_count: overrides.days?.length ?? 0,
    days: [],
    created_at: "2026-04-08T00:00:00Z",
    ...overrides,
  };
}

describe("<ProgramCommitContent />", () => {
  it("shows a placeholder message when the commit has no days", () => {
    render(<ProgramCommitContent commit={mkCommit()} />);
    expect(screen.getByText(/no days/i)).toBeInTheDocument();
  });

  it("renders days sorted by day_index", () => {
    const commit = mkCommit({
      days: [
        {
          uuid: "day-2",
          day_index: 2,
          is_rest_day: true,
          items: [],
        },
        {
          uuid: "day-0",
          day_index: 0,
          is_rest_day: false,
          items: [
            {
              uuid: "item-0",
              workout_commit_id: 10,
              workout_modifier_json: null,
              workout_commit: {
                id: 10,
                name: "Push v1",
                workout_id: 1,
                workout_name: "Push Day",
              },
            },
          ],
        },
      ],
    });
    render(<ProgramCommitContent commit={commit} />);
    const labels = screen.getAllByText(/^Day \d+$/);
    expect(labels[0]).toHaveTextContent("Day 1");
    expect(labels[1]).toHaveTextContent("Day 3");
  });

  it("renders the rest day badge for rest days", () => {
    const commit = mkCommit({
      days: [
        { uuid: "day-1", day_index: 0, is_rest_day: true, items: [] },
      ],
    });
    const { container } = render(<ProgramCommitContent commit={commit} />);
    // Badge has its own class so look for the exact element.
    expect(
      container.querySelector(".program-content-day-rest")
    ).toBeInTheDocument();
    expect(
      container.querySelector(".program-content-day-rest")?.textContent
    ).toContain("Rest day");
  });

  it("renders item workout name + click-through link", () => {
    const commit = mkCommit({
      days: [
        {
          uuid: "day-1",
          day_index: 0,
          is_rest_day: false,
          items: [
            {
              uuid: "item-1",
              workout_commit_id: 42,
              workout_modifier_json: null,
              workout_commit: {
                id: 42,
                name: "Pull v3",
                workout_id: 7,
                workout_name: "Pull Day",
                workout_slug: "pull-day",
                workout_creator: { id: 1, username: "alice" },
              },
            },
          ],
        },
      ],
    });
    render(<ProgramCommitContent commit={commit} />);
    const link = screen.getByRole("link", { name: "Pull Day" });
    expect(link).toHaveAttribute(
      "href",
      "/users/alice/workouts/pull-day?commit=42"
    );
    // Commit meta strip shows the commit name
    expect(screen.getByText("Pull v3")).toBeInTheDocument();
  });

  it("renders modifier pills when an item has modifiers", () => {
    const commit = mkCommit({
      days: [
        {
          uuid: "day-1",
          day_index: 0,
          is_rest_day: false,
          items: [
            {
              uuid: "item-1",
              workout_commit_id: 42,
              workout_modifier_json: {
                modifiers: [
                  {
                    target_uuid: "block-1",
                    target_type: "block",
                    field: "sets",
                    delta: -1,
                  },
                  {
                    target_uuid: "exercise-1",
                    target_type: "exercise",
                    field: "target_rep_range_max",
                    delta: 2,
                  },
                ],
              },
              workout_commit: {
                id: 42,
                name: "Pull v3",
                workout_id: 7,
                workout_name: "Pull Day",
                workout_slug: "pull-day",
                workout_creator: { id: 1, username: "alice" },
              },
            },
          ],
        },
      ],
    });
    render(<ProgramCommitContent commit={commit} />);
    expect(screen.getByText("sets -1")).toBeInTheDocument();
    expect(screen.getByText("rep max +2")).toBeInTheDocument();
  });
});
