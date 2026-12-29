import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  render,
  screen,
  cleanup,
  fireEvent,
  waitFor,
  within,
} from "@testing-library/react";
import {
  DraftList,
  commitEditSummary,
  groupByRepo,
} from "@/components/workspace/DraftList";
import * as drafts from "@/lib/idb/drafts";
import { DraftType, type DraftRecord } from "@/lib/idb/types";

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));

vi.mock("@/lib/idb/drafts", async () => {
  const actual = await vi.importActual<typeof import("@/lib/idb/drafts")>(
    "@/lib/idb/drafts"
  );
  return {
    ...actual,
    deleteDraft: vi.fn().mockResolvedValue(undefined),
  };
});

function makeDraft(overrides: Partial<DraftRecord> = {}): DraftRecord {
  return {
    key: "commit-edit:bundles:1",
    type: DraftType.CommitEdit,
    repoType: "bundles",
    repoId: 1,
    parentCommitHash: "abcdef1234567890",
    data: { items: [{}, {}, {}] },
    createdAt: "2026-04-08T12:00:00.000Z",
    updatedAt: "2026-04-09T12:00:00.000Z",
    ...overrides,
  };
}

describe("DraftList", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });
  afterEach(() => {
    cleanup();
    document.body.style.overflow = "";
  });

  it("groups drafts by repo and renders the count", () => {
    const items = [
      makeDraft(),
      makeDraft({
        key: "commit-edit:bundles:1#extra",
        updatedAt: "2026-04-09T13:00:00.000Z",
      }),
      makeDraft({
        key: "commit-edit:workouts:7",
        repoType: "workouts",
        repoId: 7,
        data: { blocks: [{}, {}] },
      }),
    ];
    render(
      <DraftList
        drafts={items}
        repoNames={
          new Map([
            ["bundles:1", "Bench Bundle"],
            ["workouts:7", "Push Day"],
          ])
        }
        isLoadingNames={false}
      />
    );

    expect(screen.getByText("Bench Bundle")).toBeInTheDocument();
    expect(screen.getByText("Push Day")).toBeInTheDocument();
    expect(screen.getByText("2 drafts")).toBeInTheDocument();
    expect(screen.getByText("1 draft")).toBeInTheDocument();
  });

  it("renders the parent commit hash truncated to 7 chars", () => {
    render(
      <DraftList
        drafts={[makeDraft()]}
        repoNames={new Map([["bundles:1", "Bench Bundle"]])}
        isLoadingNames={false}
      />
    );
    expect(screen.getByText("abcdef1")).toBeInTheDocument();
  });

  it("renders 'Loading bundle...' when name lookup is pending", () => {
    render(
      <DraftList
        drafts={[makeDraft()]}
        repoNames={new Map()}
        isLoadingNames
      />
    );
    expect(screen.getByText(/Loading bundle/i)).toBeInTheDocument();
  });

  it("renders 'Unnamed bundle' when name lookup completed and is missing", () => {
    render(
      <DraftList
        drafts={[makeDraft()]}
        repoNames={new Map()}
        isLoadingNames={false}
      />
    );
    expect(screen.getByText(/Unnamed bundle/i)).toBeInTheDocument();
  });

  it("collapses and re-expands the repo card on header click", () => {
    render(
      <DraftList
        drafts={[makeDraft()]}
        repoNames={new Map([["bundles:1", "Bench Bundle"]])}
        isLoadingNames={false}
      />
    );
    const header = screen.getByRole("button", { expanded: true });
    fireEvent.click(header);
    expect(
      screen.getByRole("button", { expanded: false })
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { expanded: false }));
    expect(
      screen.getByRole("button", { expanded: true })
    ).toBeInTheDocument();
  });

  it("opens delete confirmation and calls deleteDraft on confirm", async () => {
    render(
      <DraftList
        drafts={[makeDraft()]}
        repoNames={new Map([["bundles:1", "Bench Bundle"]])}
        isLoadingNames={false}
      />
    );

    fireEvent.click(screen.getByRole("button", { name: /Delete draft/i }));
    const dialog = await screen.findByRole("alertdialog", {
      name: /Delete draft\?/i,
    });

    fireEvent.click(within(dialog).getByRole("button", { name: /^Delete$/i }));

    await waitFor(() => {
      expect(drafts.deleteDraft).toHaveBeenCalledWith(
        "commit-edit:bundles:1"
      );
    });
  });

  it("Continue button links to the new-commit editor for the repo", () => {
    render(
      <DraftList
        drafts={[makeDraft()]}
        repoNames={new Map([["bundles:1", "Bench Bundle"]])}
        isLoadingNames={false}
      />
    );
    const link = screen.getByRole("link", { name: /Continue/i });
    expect(link).toHaveAttribute(
      "href",
      "/library/bundles/1/commits/new"
    );
  });
});

describe("commitEditSummary helper", () => {
  it("returns 'N exercises' for a bundle draft", () => {
    expect(
      commitEditSummary(makeDraft({ data: { items: [{}, {}, {}] } }))
    ).toBe("3 exercises");
  });
  it("returns '1 exercise' (singular) for one item", () => {
    expect(commitEditSummary(makeDraft({ data: { items: [{}] } }))).toBe(
      "1 exercise"
    );
  });
  it("returns 'N blocks' for a workout draft", () => {
    expect(
      commitEditSummary(
        makeDraft({
          repoType: "workouts",
          data: { blocks: [{}, {}, {}, {}] },
        })
      )
    ).toBe("4 blocks");
  });
  it("returns 'N days' for a program draft", () => {
    expect(
      commitEditSummary(
        makeDraft({
          repoType: "programs",
          data: { days: [{}, {}] },
        })
      )
    ).toBe("2 days");
  });
  it("falls back to 'Draft' for unknown shapes", () => {
    expect(
      commitEditSummary(makeDraft({ data: { foo: "bar" } }))
    ).toBe("Draft");
  });
  it("falls back to 'Draft' for null data", () => {
    expect(commitEditSummary(makeDraft({ data: null }))).toBe("Draft");
  });
});

describe("groupByRepo helper", () => {
  it("returns an empty array for no drafts", () => {
    expect(groupByRepo([])).toEqual([]);
  });
  it("skips drafts without repoType/repoId", () => {
    expect(
      groupByRepo([makeDraft({ repoType: undefined, repoId: undefined })])
    ).toEqual([]);
  });
  it("sorts drafts inside a group by updatedAt DESC", () => {
    const groups = groupByRepo([
      makeDraft({
        key: "commit-edit:bundles:1#a",
        updatedAt: "2026-04-08T00:00:00Z",
      }),
      makeDraft({
        key: "commit-edit:bundles:1#b",
        updatedAt: "2026-04-09T00:00:00Z",
      }),
    ]);
    expect(groups).toHaveLength(1);
    expect(groups[0].drafts[0].key).toBe("commit-edit:bundles:1#b");
    expect(groups[0].drafts[1].key).toBe("commit-edit:bundles:1#a");
  });
  it("sorts groups by their most-recent draft's updatedAt DESC", () => {
    const groups = groupByRepo([
      makeDraft({
        key: "commit-edit:bundles:1",
        repoType: "bundles",
        repoId: 1,
        updatedAt: "2026-04-08T00:00:00Z",
      }),
      makeDraft({
        key: "commit-edit:workouts:9",
        repoType: "workouts",
        repoId: 9,
        updatedAt: "2026-04-09T00:00:00Z",
      }),
    ]);
    expect(groups).toHaveLength(2);
    expect(groups[0].repoType).toBe("workouts");
    expect(groups[1].repoType).toBe("bundles");
  });
});
