import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import {
  ProgramCommitDiff,
  mapProgramCommitDiff,
  type ProgramDiffSections,
} from "@/components/vcs/ProgramCommitDiff";
import type { ProgramCommitDiffResponse } from "@/lib/types";

function emptySections(): ProgramDiffSections {
  return {
    days: { added: [], removed: [], modified: [], unchanged: [] },
    items: { added: [], removed: [], modified: [], unchanged: [] },
  };
}

describe("mapProgramCommitDiff", () => {
  it("passes added/removed/modified/unchanged through unchanged", () => {
    const response: ProgramCommitDiffResponse = {
      source_commit_id: 1,
      target_commit_id: 2,
      days: {
        added: [{ uuid: "d-1", day_index: 0, is_rest_day: false }],
        removed: [],
        modified: [
          {
            uuid: "d-2",
            from: { day_index: 1, is_rest_day: false },
            to: { day_index: 1, is_rest_day: true },
          },
        ],
        unchanged: [],
      },
      items: {
        added: [],
        removed: [
          {
            uuid: "i-1",
            parent_day_uuid: "d-3",
            workout_commit_id: 42,
            workout_modifier_json: null,
          },
        ],
        modified: [],
        unchanged: [],
      },
    };
    const sections = mapProgramCommitDiff(response);
    expect(sections.days.added).toHaveLength(1);
    expect(sections.days.modified).toHaveLength(1);
    expect(sections.items.removed).toHaveLength(1);
    expect(sections.items.removed[0].uuid).toBe("i-1");
  });

  it("defaults missing sub-arrays to empty", () => {
    const response = {
      source_commit_id: 1,
      target_commit_id: 2,
      days: {},
      items: {},
    } as unknown as ProgramCommitDiffResponse;
    const sections = mapProgramCommitDiff(response);
    expect(sections.days.added).toEqual([]);
    expect(sections.days.removed).toEqual([]);
    expect(sections.days.modified).toEqual([]);
    expect(sections.days.unchanged).toEqual([]);
    expect(sections.items.added).toEqual([]);
  });
});

describe("<ProgramCommitDiff />", () => {
  it("shows the no-changes message when every section is empty", () => {
    render(<ProgramCommitDiff sections={emptySections()} />);
    expect(screen.getByText(/no changes/i)).toBeInTheDocument();
  });

  it("renders a Day changes section when days have entries", () => {
    const sections: ProgramDiffSections = {
      days: {
        added: [{ uuid: "aaaaaabc", day_index: 0, is_rest_day: false }],
        removed: [],
        modified: [],
        unchanged: [],
      },
      items: { added: [], removed: [], modified: [], unchanged: [] },
    };
    render(<ProgramCommitDiff sections={sections} />);
    expect(screen.getByText(/Day changes/i)).toBeInTheDocument();
    expect(screen.getByText("aaaaaa")).toBeInTheDocument();
  });

  it("renders a Day-item changes section with a removed row", () => {
    const sections: ProgramDiffSections = {
      days: { added: [], removed: [], modified: [], unchanged: [] },
      items: {
        added: [],
        removed: [
          {
            uuid: "itemuuid",
            parent_day_uuid: "dayyuuid",
            workout_commit_id: 99,
            workout_modifier_json: null,
          },
        ],
        modified: [],
        unchanged: [],
      },
    };
    render(<ProgramCommitDiff sections={sections} />);
    expect(screen.getByText(/Day-item changes/i)).toBeInTheDocument();
    expect(screen.getByText("itemuu")).toBeInTheDocument();
    expect(screen.getByText(/workout commit #99/i)).toBeInTheDocument();
  });

  it("renders a modified item row with from → to workout commit ids", () => {
    const sections: ProgramDiffSections = {
      days: { added: [], removed: [], modified: [], unchanged: [] },
      items: {
        added: [],
        removed: [],
        modified: [
          {
            uuid: "itemuuid",
            from: {
              parent_day_uuid: "dayuuid",
              workout_commit_id: 1,
              workout_modifier_json: null,
            },
            to: {
              parent_day_uuid: "dayuuid",
              workout_commit_id: 2,
              workout_modifier_json: null,
            },
          },
        ],
        unchanged: [],
      },
    };
    render(<ProgramCommitDiff sections={sections} />);
    expect(screen.getByText(/workout commit #1 → #2/i)).toBeInTheDocument();
  });
});
