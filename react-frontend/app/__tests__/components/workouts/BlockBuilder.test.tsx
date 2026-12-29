import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  render,
  screen,
  cleanup,
  fireEvent,
  waitFor,
} from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

vi.mock("@/lib/api/library", () => ({
  getLibrary: vi.fn(),
}));
vi.mock("@/lib/api/discover", () => ({
  discover: vi.fn(),
}));
vi.mock("@/lib/api/lookups", () => ({
  getMuscles: vi.fn(),
  getMuscleGroups: vi.fn(),
  getCategories: vi.fn(),
  getBlockTypes: vi.fn(),
  getVisibilityTypes: vi.fn(),
}));

import {
  BlockBuilder,
  blockBuilderCollisionDetection,
  computeDragEndResult,
} from "@/components/workouts/BlockBuilder";
import {
  type BlockChildItem,
  type BlockExerciseItem,
  type BlockPickerItem,
} from "@/components/workouts/blockTree";
import * as libraryApi from "@/lib/api/library";
import * as discoverApi from "@/lib/api/discover";
import * as lookupsApi from "@/lib/api/lookups";
import {
  mockAxiosResponse,
  mockDiscoverResponse,
  mockLibraryResponse,
} from "@/__tests__/helpers/paginatedMocks";
import type { Exercise } from "@/lib/types";

function makeExercise(id: number, name: string): Exercise {
  return {
    id,
    name,
    slug: name.toLowerCase().replace(/\s+/g, "-"),
    description: `${name} description`,
    creator: { id: 1, username: "tester" },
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
}

function exItem(id: number, name: string): BlockExerciseItem {
  return {
    kind: "exercise",
    uuid: null,
    exercise: makeExercise(id, name),
    target_rep_range_min: 8,
    target_rep_range_max: 12,
  };
}

function blockItem(
  uuid: string | null,
  items: BlockChildItem[] = [],
  overrides: Partial<BlockPickerItem> = {}
): BlockPickerItem {
  return {
    kind: "block",
    uuid,
    block_type_id: 1,
    sets: 3,
    rest_after_round_seconds: 60,
    items,
    ...overrides,
  };
}

function harness() {
  const client = new QueryClient({
    defaultOptions: {
      queries: { retry: false },
      mutations: { retry: false },
    },
  });
  function Wrapper({ children }: { children: React.ReactNode }) {
    return (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    );
  }
  return { client, Wrapper };
}

describe("BlockBuilder", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(lookupsApi.getBlockTypes).mockResolvedValue(
      mockAxiosResponse({
        data: [
          { id: 1, name: "straight_set", is_default: false },
          { id: 2, name: "Superset", is_default: false },
          { id: 3, name: "Circuit", is_default: false },
          { id: 4, name: "AMRAP", is_default: false },
          { id: 5, name: "Block", is_default: true },
          { id: 6, name: "Tri-set", is_default: false },
        ],
      })
    );
    vi.mocked(libraryApi.getLibrary).mockResolvedValue(
      mockLibraryResponse([]),
    );
    vi.mocked(discoverApi.discover).mockResolvedValue(
      mockDiscoverResponse([]),
    );
    vi.mocked(lookupsApi.getMuscles).mockResolvedValue(
      mockAxiosResponse({ data: [] }),
    );
    vi.mocked(lookupsApi.getMuscleGroups).mockResolvedValue(
      mockAxiosResponse({ data: [] }),
    );
    vi.mocked(lookupsApi.getCategories).mockResolvedValue(
      mockAxiosResponse({ data: [] }),
    );
  });
  afterEach(() => cleanup());

  it("renders the empty placeholder when there are no blocks", () => {
    const { Wrapper } = harness();
    render(<BlockBuilder value={[]} onChange={() => {}} />, {
      wrapper: Wrapper,
    });
    expect(screen.getByText(/no blocks yet/i)).toBeInTheDocument();
  });

  it("renders an existing top-level block with its exercises (items-only shape)", () => {
    const value: BlockPickerItem[] = [
      blockItem("block-1-uuid", [exItem(1, "Squat")]),
    ];
    const { Wrapper } = harness();
    render(<BlockBuilder value={value} onChange={() => {}} />, {
      wrapper: Wrapper,
    });
    expect(screen.getByText("Squat")).toBeInTheDocument();
    expect(screen.getByText("Block 1")).toBeInTheDocument();
  });

  it("renders a block with only nested children", async () => {
    const value: BlockPickerItem[] = [
      blockItem("parent", [
        blockItem("child", [exItem(1, "Curl")]),
      ]),
    ];
    const { Wrapper } = harness();
    render(<BlockBuilder value={value} onChange={() => {}} />, {
      wrapper: Wrapper,
    });
    expect(screen.getByText("Block 1")).toBeInTheDocument();
    await waitFor(() => {
      expect(screen.getByText("Sub-block 1")).toBeInTheDocument();
    });
    expect(screen.getByText("Curl")).toBeInTheDocument();
  });

  it("**CANARY** — renders a block with interleaved [exercise, block, exercise] in the correct DOM order", async () => {
    const value: BlockPickerItem[] = [
      blockItem("parent", [
        exItem(1, "First"),
        blockItem("middle", [exItem(10, "Deep")]),
        exItem(2, "Last"),
      ]),
    ];
    const { Wrapper } = harness();
    const { container } = render(
      <BlockBuilder value={value} onChange={() => {}} />,
      { wrapper: Wrapper }
    );
    // Grab the parent block's items list (the first .block-builder-items
    // element is the parent's).
    const parentItems = container.querySelector(".block-builder-items");
    expect(parentItems).not.toBeNull();
    const directChildren = Array.from(parentItems!.children);
    // Each direct child is either a .block-builder-exercise or a
    // .block-builder-block.
    expect(directChildren).toHaveLength(3);
    expect(directChildren[0].getAttribute("data-kind")).toBe("exercise");
    expect(directChildren[1].getAttribute("data-kind")).toBe("block");
    expect(directChildren[2].getAttribute("data-kind")).toBe("exercise");
    // Verify the right exercises in the right slots.
    expect(directChildren[0]).toHaveTextContent("First");
    expect(directChildren[2]).toHaveTextContent("Last");
    // And the nested block shows its own exercise.
    await waitFor(() => {
      expect(screen.getByText("Deep")).toBeInTheDocument();
    });
  });

  it("disables every action when disabled prop is true", () => {
    const value: BlockPickerItem[] = [
      blockItem(null, [exItem(1, "Squat")]),
    ];
    const { Wrapper } = harness();
    render(
      <BlockBuilder value={value} onChange={() => {}} disabled={true} />,
      { wrapper: Wrapper }
    );
    expect(
      screen.getByRole("button", { name: /remove block 1/i })
    ).toBeDisabled();
    expect(
      screen.getByRole("button", { name: /remove squat/i })
    ).toBeDisabled();
  });

  it("removes a block via the per-block remove button", async () => {
    const value: BlockPickerItem[] = [
      blockItem("block-1"),
      blockItem("block-2"),
    ];
    const onChange = vi.fn();
    const { Wrapper } = harness();
    render(<BlockBuilder value={value} onChange={onChange} />, {
      wrapper: Wrapper,
    });
    await waitFor(() => {
      expect(
        screen.getByRole("button", { name: /remove block 1/i })
      ).not.toBeDisabled();
    });
    fireEvent.click(screen.getByRole("button", { name: /remove block 1/i }));
    expect(onChange).toHaveBeenCalledWith([value[1]]);
  });

  it("removes an exercise via the per-exercise remove button", async () => {
    const value: BlockPickerItem[] = [
      blockItem("b", [exItem(1, "Squat"), exItem(2, "Row")]),
    ];
    const onChange = vi.fn();
    const { Wrapper } = harness();
    render(<BlockBuilder value={value} onChange={onChange} />, {
      wrapper: Wrapper,
    });
    fireEvent.click(screen.getByRole("button", { name: /remove squat/i }));
    const next = onChange.mock.calls[0][0] as BlockPickerItem[];
    expect(next[0].items).toHaveLength(1);
    const first = next[0].items[0];
    expect(first.kind).toBe("exercise");
    if (first.kind === "exercise") expect(first.exercise.id).toBe(2);
  });

  it("adds a top-level block via the Add block button", async () => {
    const onChange = vi.fn();
    const { Wrapper } = harness();
    render(<BlockBuilder value={[]} onChange={onChange} />, {
      wrapper: Wrapper,
    });
    await waitFor(() => {
      expect(
        screen.getByRole("button", { name: /^add block$/i })
      ).not.toBeDisabled();
    });
    fireEvent.click(screen.getByRole("button", { name: /^add block$/i }));
    expect(onChange).toHaveBeenCalledTimes(1);
    const next = onChange.mock.calls[0][0] as BlockPickerItem[];
    expect(next).toHaveLength(1);
    expect(next[0].block_type_id).toBe(5); // is_default=true → "Block" (id=5)
    expect(next[0].uuid).toBeNull();
    expect(next[0].items).toEqual([]);
  });

  it("adds a nested child block via the per-block 'Add nested block' button", async () => {
    const value: BlockPickerItem[] = [
      blockItem("parent", [exItem(1, "Pull-up")]),
    ];
    const onChange = vi.fn();
    const { Wrapper } = harness();
    render(<BlockBuilder value={value} onChange={onChange} />, {
      wrapper: Wrapper,
    });
    await waitFor(() => {
      expect(
        screen.getByRole("button", { name: /add nested block/i })
      ).not.toBeDisabled();
    });
    fireEvent.click(
      screen.getByRole("button", { name: /add nested block/i })
    );
    expect(onChange).toHaveBeenCalledTimes(1);
    const next = onChange.mock.calls[0][0] as BlockPickerItem[];
    // The parent now has 2 items: the original exercise + the new block.
    expect(next[0].items).toHaveLength(2);
    expect(next[0].items[0].kind).toBe("exercise");
    expect(next[0].items[1].kind).toBe("block");
    if (next[0].items[1].kind === "block") {
      expect(next[0].items[1].uuid).toBeNull();
    }
  });

  it("hides the 'Add nested block' button at maximum nesting depth", () => {
    // Build a chain exactly MAX_BLOCK_DEPTH levels deep so the deepest
    // node cannot accept children.
    let leaf: BlockPickerItem = blockItem("leaf", [exItem(1, "Push-up")]);
    for (let i = 0; i < 9; i++) {
      leaf = blockItem(`level-${i}`, [leaf]);
    }
    const { Wrapper } = harness();
    render(<BlockBuilder value={[leaf]} onChange={() => {}} />, {
      wrapper: Wrapper,
    });
    // The deepest sub-block should show the "Maximum nesting depth"
    // message.
    expect(
      screen.getByText(/maximum nesting depth/i)
    ).toBeInTheDocument();
  });

  it("shows the existing badge for items whose uuid is in parentUuids", () => {
    const value: BlockPickerItem[] = [
      {
        kind: "block",
        uuid: "block-uuid",
        block_type_id: 1,
        sets: 3,
        rest_after_round_seconds: 60,
        items: [
          {
            kind: "exercise",
            uuid: "ex-uuid",
            exercise: makeExercise(1, "Squat"),
            target_rep_range_min: 8,
            target_rep_range_max: 12,
          },
        ],
      },
    ];
    const parentUuids = new Set(["block-uuid", "ex-uuid"]);
    const { Wrapper } = harness();
    render(
      <BlockBuilder
        value={value}
        onChange={() => {}}
        parentUuids={parentUuids}
      />,
      { wrapper: Wrapper }
    );
    expect(
      screen.getAllByText(/existing/i).length
    ).toBeGreaterThanOrEqual(2);
  });

  it("updates the sets field on a block", async () => {
    const value: BlockPickerItem[] = [
      blockItem("b", [exItem(1, "Curl")]),
    ];
    const onChange = vi.fn();
    const { Wrapper } = harness();
    render(<BlockBuilder value={value} onChange={onChange} />, {
      wrapper: Wrapper,
    });
    await waitFor(() => {
      const setsInput = screen.getByLabelText(/block 1 sets/i);
      expect(setsInput).not.toBeDisabled();
    });
    const setsInput = screen.getByLabelText(
      /block 1 sets/i
    ) as HTMLInputElement;
    fireEvent.change(setsInput, { target: { value: "5" } });
    expect(onChange).toHaveBeenCalled();
    const next = onChange.mock.calls[
      onChange.mock.calls.length - 1
    ][0] as BlockPickerItem[];
    expect(next[0].sets).toBe(5);
  });

  it("renders an inline rep-range error when min > max", () => {
    const value: BlockPickerItem[] = [
      {
        kind: "block",
        uuid: "b",
        block_type_id: 1,
        sets: 3,
        rest_after_round_seconds: 60,
        items: [
          {
            kind: "exercise",
            uuid: null,
            exercise: makeExercise(1, "Row"),
            target_rep_range_min: 12,
            target_rep_range_max: 5,
          },
        ],
      },
    ];
    const { Wrapper } = harness();
    render(<BlockBuilder value={value} onChange={() => {}} />, {
      wrapper: Wrapper,
    });
    expect(
      screen.getByText(/min reps must be ≤ max reps/i)
    ).toBeInTheDocument();
  });

  it("moves a top-level block down via the chevron-down button", async () => {
    const value: BlockPickerItem[] = [
      blockItem("a"),
      blockItem("b"),
    ];
    const onChange = vi.fn();
    const { Wrapper } = harness();
    render(<BlockBuilder value={value} onChange={onChange} />, {
      wrapper: Wrapper,
    });
    await waitFor(() => {
      expect(
        screen.getByRole("button", { name: /move block 1 down/i })
      ).not.toBeDisabled();
    });
    fireEvent.click(
      screen.getByRole("button", { name: /move block 1 down/i })
    );
    const next = onChange.mock.calls[0][0] as BlockPickerItem[];
    expect(next.map((b) => b.uuid)).toEqual(["b", "a"]);
  });

  it("renders a drag handle for every block and exercise", () => {
    const value: BlockPickerItem[] = [
      blockItem("b", [exItem(1, "Curl")]),
    ];
    const { Wrapper } = harness();
    render(<BlockBuilder value={value} onChange={() => {}} />, {
      wrapper: Wrapper,
    });
    expect(
      screen.getByRole("button", { name: /drag block 1/i })
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /drag curl/i })
    ).toBeInTheDocument();
  });

  // ── Phase 3 (future feature 03): default type + inline picker ──────

  it("does not open any modal/dialog when + button creates a block", async () => {
    const onChange = vi.fn();
    const { Wrapper } = harness();
    render(<BlockBuilder value={[]} onChange={onChange} />, {
      wrapper: Wrapper,
    });
    await waitFor(() => {
      expect(
        screen.getByRole("button", { name: /^add block$/i })
      ).not.toBeDisabled();
    });
    fireEvent.click(screen.getByRole("button", { name: /^add block$/i }));
    expect(onChange).toHaveBeenCalledTimes(1);
    // No dialog / modal / overlay rendered by the create action.
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });

  it("falls back to the row named 'Block' when no is_default row is present", async () => {
    vi.mocked(lookupsApi.getBlockTypes).mockResolvedValueOnce(
      mockAxiosResponse({
        data: [
          { id: 1, name: "straight_set", is_default: false },
          { id: 2, name: "Superset", is_default: false },
          { id: 5, name: "Block", is_default: false },
        ],
      })
    );
    const onChange = vi.fn();
    const { Wrapper } = harness();
    render(<BlockBuilder value={[]} onChange={onChange} />, {
      wrapper: Wrapper,
    });
    await waitFor(() => {
      expect(
        screen.getByRole("button", { name: /^add block$/i })
      ).not.toBeDisabled();
    });
    fireEvent.click(screen.getByRole("button", { name: /^add block$/i }));
    const next = onChange.mock.calls[0][0] as BlockPickerItem[];
    expect(next[0].block_type_id).toBe(5); // fallback to name "Block"
  });

  it("falls back to the first row when neither is_default nor 'Block' is present", async () => {
    const warnSpy = vi
      .spyOn(console, "warn")
      .mockImplementation(() => undefined);
    vi.mocked(lookupsApi.getBlockTypes).mockResolvedValueOnce(
      mockAxiosResponse({
        data: [
          { id: 1, name: "straight_set", is_default: false },
          { id: 2, name: "Superset", is_default: false },
        ],
      })
    );
    const onChange = vi.fn();
    const { Wrapper } = harness();
    render(<BlockBuilder value={[]} onChange={onChange} />, {
      wrapper: Wrapper,
    });
    await waitFor(() => {
      expect(
        screen.getByRole("button", { name: /^add block$/i })
      ).not.toBeDisabled();
    });
    fireEvent.click(screen.getByRole("button", { name: /^add block$/i }));
    const next = onChange.mock.calls[0][0] as BlockPickerItem[];
    expect(next[0].block_type_id).toBe(1); // first entry
    expect(warnSpy).toHaveBeenCalled();
    warnSpy.mockRestore();
  });

  it("renders the block type as a chip trigger, not a native select", async () => {
    const value: BlockPickerItem[] = [blockItem("b")];
    const { Wrapper } = harness();
    render(<BlockBuilder value={value} onChange={() => {}} />, {
      wrapper: Wrapper,
    });
    // Wait for the lookup query to resolve so the chip shows the type name.
    await waitFor(() => {
      const btn = screen.getByRole("button", { name: /block 1 type/i });
      expect(btn).toHaveTextContent(/straight set/i);
    });
    // Chip trigger is a <button>, not a <select>.
    const chip = screen.getByRole("button", { name: /block 1 type/i });
    expect(chip.tagName).toBe("BUTTON");
    expect(
      screen.queryByRole("combobox", { name: /block 1 type/i })
    ).toBeNull();
  });

  // ── H.6.1: UnifiedFilterPanel variant="picker" rewire ────────────────
  //
  // Opening the inline picker from "Add exercise" must now mount the
  // full library-mirror panel (source pill + search + muscles +
  // categories + sort + forked + date range) and swap the query
  // endpoint when the user flips the source pill to "Public".

  it("renders <UnifiedFilterPanel variant='picker'> when Add exercise opens the picker", async () => {
    const { Wrapper } = harness();
    render(
      <BlockBuilder
        value={[blockItem("b1", [])]}
        onChange={() => {}}
      />,
      { wrapper: Wrapper },
    );
    fireEvent.click(screen.getByRole("button", { name: /add exercise/i }));

    // Filter panel aside mounted with the picker aria-label.
    await waitFor(() => {
      expect(
        screen.getByRole("complementary", {
          name: /exercise picker filters/i,
        }),
      ).toBeInTheDocument();
    });

    // Source tri-pill rendered (H.5.1 slot).
    const sourceRow = screen.getByRole("tablist", { name: /source/i });
    expect(sourceRow).toBeInTheDocument();
    expect(
      screen.getByRole("tab", { name: /my library/i }),
    ).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("tab", { name: /^hidden$/i })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: /^public$/i })).toBeInTheDocument();

    // types slot stays locked to "exercise" → the types chip row does NOT
    // render in the picker.
    expect(
      screen.queryByRole("group", { name: /asset types/i }),
    ).toBeNull();
  });

  it("defaults to getLibrary(is_library='true') and skips discover", async () => {
    const { Wrapper } = harness();
    render(
      <BlockBuilder
        value={[blockItem("b1", [])]}
        onChange={() => {}}
      />,
      { wrapper: Wrapper },
    );
    fireEvent.click(screen.getByRole("button", { name: /add exercise/i }));

    await waitFor(() => {
      expect(libraryApi.getLibrary).toHaveBeenCalled();
    });
    const firstCall = vi.mocked(libraryApi.getLibrary).mock.calls[0][0]!;
    expect(firstCall.is_library).toBe("true");
    expect(firstCall.types).toBe("exercise");
    expect(discoverApi.discover).not.toHaveBeenCalled();
  });

  it("swaps to discover when the source pill flips to 'Public'", async () => {
    const { Wrapper } = harness();
    render(
      <BlockBuilder
        value={[blockItem("b1", [])]}
        onChange={() => {}}
      />,
      { wrapper: Wrapper },
    );
    fireEvent.click(screen.getByRole("button", { name: /add exercise/i }));
    await waitFor(() => expect(libraryApi.getLibrary).toHaveBeenCalled());

    fireEvent.click(screen.getByRole("tab", { name: /^public$/i }));

    await waitFor(() => {
      expect(discoverApi.discover).toHaveBeenCalled();
    });
    const discoverCall = vi.mocked(discoverApi.discover).mock.calls[0][0]!;
    expect(discoverCall.types).toBe("exercise");
  });

  it("calls onPick with the full Exercise object when a row is added", async () => {
    const ex = makeExercise(42, "Bench Press");
    vi.mocked(libraryApi.getLibrary).mockResolvedValue(
      mockLibraryResponse([{ type: "exercise", data: ex }]),
    );
    const onChange = vi.fn();
    const { Wrapper } = harness();
    render(
      <BlockBuilder
        value={[blockItem("b1", [])]}
        onChange={onChange}
      />,
      { wrapper: Wrapper },
    );
    fireEvent.click(screen.getByRole("button", { name: /add exercise/i }));
    await waitFor(() =>
      // Name row renders with the bundle-picker-result-name class — row
      // description also contains "Bench Press" so we scope by class.
      expect(
        document.querySelector(".bundle-picker-result-name")?.textContent,
      ).toMatch(/bench press/i),
    );
    fireEvent.click(screen.getByRole("button", { name: /^add$/i }));

    // onChange fires with a block whose items include the picked exercise.
    expect(onChange).toHaveBeenCalled();
    const next = onChange.mock.calls.at(-1)![0] as BlockPickerItem[];
    const firstBlock = next[0];
    if (firstBlock.kind !== "block") throw new Error("expected block");
    expect(firstBlock.items).toHaveLength(1);
    const firstItem = firstBlock.items[0];
    if (firstItem.kind !== "exercise") throw new Error("expected exercise");
    expect(firstItem.exercise.id).toBe(42);
  });

  it("closes the picker when the Cancel button is clicked", async () => {
    const { Wrapper } = harness();
    render(
      <BlockBuilder
        value={[blockItem("b1", [])]}
        onChange={() => {}}
      />,
      { wrapper: Wrapper },
    );
    fireEvent.click(screen.getByRole("button", { name: /add exercise/i }));
    await waitFor(() =>
      expect(
        screen.getByRole("dialog", { name: /pick an exercise/i }),
      ).toBeInTheDocument(),
    );
    fireEvent.click(
      screen.getByRole("button", { name: /close picker/i }),
    );
    expect(
      screen.queryByRole("dialog", { name: /pick an exercise/i }),
    ).toBeNull();
  });
});

// ── Simulated drag tests via computeDragEndResult ──────────────────────
// These tests exercise the same code path the BlockBuilder's
// onDragEnd uses (the handler is `computeDragEndResult` + toast +
// onChange plumbing). Calling it directly avoids flaky synthetic
// pointer events while still verifying the full integration pipeline:
// decodeItemPath → decodeDropTarget → canDropNodeAt → moveNode.

describe("BlockBuilder — computeDragEndResult (simulated drag)", () => {
  it("valid reorder within the root container", () => {
    const value: BlockPickerItem[] = [
      blockItem("a"),
      blockItem("b"),
      blockItem("c"),
    ];
    const result = computeDragEndResult(value, "item::0", "item::2");
    expect(result.kind).toBe("move");
    if (result.kind === "move") {
      expect(result.next.map((b) => b.uuid)).toEqual(["b", "c", "a"]);
    }
  });

  it("valid cross-parent move (exercise from block A to block B)", () => {
    const value: BlockPickerItem[] = [
      blockItem("a", [exItem(1, "Squat"), exItem(2, "Row")]),
      blockItem("b", [exItem(3, "Press")]),
    ];
    const result = computeDragEndResult(value, "item::0/0", "item::1/0");
    expect(result.kind).toBe("move");
    if (result.kind === "move") {
      expect(result.next[0].items).toHaveLength(1);
      expect(result.next[1].items).toHaveLength(2);
      const firstOfB = result.next[1].items[0];
      expect(firstOfB.kind).toBe("exercise");
      if (firstOfB.kind === "exercise") {
        expect(firstOfB.exercise.id).toBe(1); // Squat arrived at index 0
      }
    }
  });

  it("cycle attempt — dropping a block onto its own descendant is rejected", () => {
    const value: BlockPickerItem[] = [
      blockItem("a", [
        blockItem("a-1", [blockItem("a-1-1")]),
      ]),
    ];
    // Drag block at path [0] onto item at path [0,0,0] — which is a
    // descendant of [0].
    const result = computeDragEndResult(value, "item::0", "item::0/0/0");
    expect(result.kind).toBe("reject");
    if (result.kind === "reject") {
      expect(result.reason).toMatch(/cannot be dropped into itself/i);
    }
  });

  it("depth overflow attempt is rejected", () => {
    // Build a chain of depth 8 on the left, and a subtree of depth 3
    // on the right. Dropping the right subtree into the deepest left
    // block would push its leaf to depth 11 > 10.
    let leaf: BlockPickerItem = blockItem("leaf");
    for (let i = 0; i < 7; i++) {
      leaf = blockItem(`wrap-${i}`, [leaf]);
    }
    const subtree = blockItem("sub", [
      blockItem("sub-1", [blockItem("sub-1-1")]),
    ]);
    const value: BlockPickerItem[] = [leaf, subtree];
    // Path [0,0,0,0,0,0,0,0] points to `leaf` at depth 8.
    const result = computeDragEndResult(
      value,
      "item::1",
      "container::0/0/0/0/0/0/0/0"
    );
    expect(result.kind).toBe("reject");
    if (result.kind === "reject") {
      expect(result.reason).toMatch(/maximum nesting depth/i);
    }
  });

  it("exercise-into-root attempt is rejected", () => {
    const value: BlockPickerItem[] = [
      blockItem("a", [exItem(1, "Squat")]),
    ];
    // Drag exercise at [0,0] onto the root container.
    const result = computeDragEndResult(value, "item::0/0", "container::root");
    expect(result.kind).toBe("reject");
    if (result.kind === "reject") {
      expect(result.reason).toMatch(/workout root/i);
    }
  });

  it("no-op when active equals over", () => {
    const value: BlockPickerItem[] = [blockItem("a")];
    const result = computeDragEndResult(value, "item::0", "item::0");
    expect(result.kind).toBe("noop");
  });

  it("no-op when overId is null", () => {
    const value: BlockPickerItem[] = [blockItem("a")];
    const result = computeDragEndResult(value, "item::0", null);
    expect(result.kind).toBe("noop");
  });

  // Phase 18.1 (MT-69) regression: drag a root-level block into a
  // higher-indexed sibling block's items. Before the fix the item
  // disappeared because `moveNode` removed it from the root (shifting
  // the sibling down) and then tried to insert at the now-stale
  // blockPath [1].
  it("valid cross-parent move (root block into a higher-indexed sibling's items)", () => {
    const value: BlockPickerItem[] = [
      blockItem("a"),
      blockItem("b"),
    ];
    // Drag block A ([0]) onto the container of B's items list.
    const result = computeDragEndResult(value, "item::0", "container::1");
    expect(result.kind).toBe("move");
    if (result.kind === "move") {
      expect(result.next).toHaveLength(1);
      expect(result.next[0].uuid).toBe("b");
      expect(result.next[0].items).toHaveLength(1);
      const nested = result.next[0].items[0];
      expect(nested.kind).toBe("block");
      if (nested.kind === "block") expect(nested.uuid).toBe("a");
    }
  });

  // Phase 18.1 (MT-69) regression: drop the dragged item back on its
  // own slot. Must be a noop — no state change, no toast. Guards the
  // "disappear on drop-to-origin" path.
  it("no-op when dropping back onto the source's own slot", () => {
    const value: BlockPickerItem[] = [
      blockItem("a", [exItem(1, "Squat"), exItem(2, "Row")]),
    ];
    const result = computeDragEndResult(value, "item::0/0", "item::0/0");
    expect(result.kind).toBe("noop");
  });

  // Phase B (Workout DnD v2): the previous Phase 18 assertion claimed
  // this was a noop, on the basis that arrayMove(i, i+1) was a no-op.
  // It's not — it's a real swap with the adjacent sibling. The Phase 18
  // assertion broke the "drag onto the next item to swap" interaction.
  // The "released without intent" case the +1 arm was actually catching
  // is now handled by the delta-gate in handleDragEnd, not here.
  it("swaps with the adjacent sibling when dropping onto its slot", () => {
    const value: BlockPickerItem[] = [
      blockItem("a", [exItem(1, "Squat"), exItem(2, "Row")]),
    ];
    // Drag [0,0] (Squat) onto [0,1] (Row's slot).
    const result = computeDragEndResult(value, "item::0/0", "item::0/1");
    expect(result.kind).toBe("move");
    if (result.kind === "move") {
      const items = result.next[0].items;
      expect(items).toHaveLength(2);
      // Order is now [Row, Squat] — they swapped.
      expect(items[0].kind === "exercise" && items[0].exercise.id).toBe(2);
      expect(items[1].kind === "exercise" && items[1].exercise.id).toBe(1);
    }
  });

  // Phase B regression: drop on a different parent at the same index
  // must produce a move. (This was already covered by the Phase A
  // "valid cross-parent move" test, but the Phase B plan body listed
  // it explicitly so the regression matrix is complete.)
  it("moves when dropping on a different parent at the same index", () => {
    const value: BlockPickerItem[] = [
      blockItem("a", [exItem(1, "Squat")]),
      blockItem("b", [exItem(2, "Row")]),
    ];
    // Drag [0,0] (Squat) onto [1,0] (Row's slot — same index, different
    // parent).
    const result = computeDragEndResult(value, "item::0/0", "item::1/0");
    expect(result.kind).toBe("move");
    if (result.kind === "move") {
      expect(result.next[0].items).toHaveLength(0);
      expect(result.next[1].items).toHaveLength(2);
      const firstOfB = result.next[1].items[0];
      expect(firstOfB.kind === "exercise" && firstOfB.exercise.id).toBe(1); // Squat arrived at index 0
    }
  });

  // Phase B regression: drop on root after dragging a sub-block out,
  // then dropping it back into its original parent at a fresh index,
  // must produce a move at each step. The two calls are independent;
  // each is verified independently here.
  it("moves a sub-block out to root, then back into its original parent", () => {
    // Step 1: drag sub-block [0,0] out to root[1].
    const value1: BlockPickerItem[] = [
      blockItem("parent", [
        blockItem("sub", [exItem(1, "Pulldown")]),
        exItem(2, "Curl"),
      ]),
    ];
    const out = computeDragEndResult(value1, "item::0/0", "container::root");
    expect(out.kind).toBe("move");
    if (out.kind !== "move") return;
    // Parent now has only the curl; sub is at root[1].
    expect(out.next).toHaveLength(2);
    expect(out.next[0].items).toHaveLength(1);
    const newSub = out.next[1];
    expect(newSub.kind === "block" && newSub.uuid).toBe("sub");

    // Step 2: drag sub (now at [1]) back into parent ([0])'s items at
    // index 0. This was the false-positive scenario in Phase 18 — the
    // +1 arm could fire because [1] was adjacent. Phase B drops the +1
    // arm, so the move proceeds.
    const back = computeDragEndResult(out.next, "item::1", "item::0/0");
    expect(back.kind).toBe("move");
    if (back.kind !== "move") return;
    // Sub is back inside parent; only one root entry remains.
    expect(back.next).toHaveLength(1);
    expect(back.next[0].items.length).toBeGreaterThanOrEqual(1);
    const restoredFirst = back.next[0].items[0];
    expect(restoredFirst.kind === "block" && restoredFirst.uuid).toBe("sub");
  });
});

// ── Workout DnD v2 Phase A.Z.1 ─────────────────────────────────────────
// Direct tests for the composed collision-detection strategy. The
// strategy must (a) prefer pointer-within (the deepest container the
// pointer is inside, the cross-parent-drag case), and (b) fall back to
// rect-intersection when no pointer is available (keyboard / touch
// drag). closestCenter — the previous strategy — fails (a) because a
// parent container's center can be closer to the pointer than its
// child's center, picking the wrong target.

describe("blockBuilderCollisionDetection (Phase A.1)", () => {
  function rect(left: number, top: number, width: number, height: number) {
    return {
      width,
      height,
      top,
      bottom: top + height,
      left,
      right: left + width,
    };
  }

  function container(id: string, r: ReturnType<typeof rect>) {
    return {
      id,
      key: id,
      disabled: false,
      rect: { current: r },
      node: { current: null },
      data: { current: undefined },
    };
  }

  it("returns the inner container's collision when pointer is inside both nested rects", () => {
    const outer = rect(0, 0, 200, 200);
    const inner = rect(50, 50, 100, 100);
    const droppableRects = new Map<string, ReturnType<typeof rect>>([
      ["outer", outer],
      ["inner", inner],
    ]);
    const collisions = blockBuilderCollisionDetection({
      active: {
        id: "drag",
        rect: { current: { initial: null, translated: null } },
        data: { current: undefined },
      },
      pointerCoordinates: { x: 100, y: 100 },
      collisionRect: rect(90, 90, 20, 20),
      droppableRects,
      droppableContainers: [container("outer", outer), container("inner", inner)],
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
    } as any);
    const ids = collisions.map((c) => c.id);
    // pointerWithin returns both containers (the pointer is inside both
    // rects), but the inner is what callers actually need — and crucially
    // it MUST be in the result. closestCenter would prefer the inner only
    // if its center happened to be closer; pointerWithin guarantees it.
    expect(ids).toContain("inner");
  });

  it("falls back to rectIntersection when no pointer coordinates (keyboard drag)", () => {
    const outer = rect(0, 0, 200, 200);
    const droppableRects = new Map<string, ReturnType<typeof rect>>([
      ["outer", outer],
    ]);
    const collisions = blockBuilderCollisionDetection({
      active: {
        id: "drag",
        rect: { current: { initial: null, translated: null } },
        data: { current: undefined },
      },
      pointerCoordinates: null,
      collisionRect: rect(50, 50, 50, 50),
      droppableRects,
      droppableContainers: [container("outer", outer)],
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
    } as any);
    expect(collisions.map((c) => c.id)).toContain("outer");
  });

  it("falls back to rectIntersection when pointer is outside every droppable", () => {
    const outer = rect(0, 0, 100, 100);
    const droppableRects = new Map<string, ReturnType<typeof rect>>([
      ["outer", outer],
    ]);
    const collisions = blockBuilderCollisionDetection({
      active: {
        id: "drag",
        rect: { current: { initial: null, translated: null } },
        data: { current: undefined },
      },
      pointerCoordinates: { x: 500, y: 500 },
      // The dragged item's rect overlaps the outer container even
      // though the pointer is far away (e.g. mid-fling).
      collisionRect: rect(50, 50, 80, 80),
      droppableRects,
      droppableContainers: [container("outer", outer)],
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
    } as any);
    // pointerWithin → empty (pointer far outside); rectIntersection
    // picks `outer` because its rect overlaps the collisionRect.
    expect(collisions.map((c) => c.id)).toContain("outer");
  });
});
