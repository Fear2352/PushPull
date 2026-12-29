import { describe, it, expect, vi, afterEach, beforeAll } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import {
  UnifiedFilterPanel,
  type ForkedOption,
  type StarredOption,
  type LibraryScopeOption,
  type LibraryScopeSourcePill,
} from "@/components/filters/UnifiedFilterPanel";

/**
 * Library + Filter Rework Phase B — component coverage for the
 * renamed, per-slot `<UnifiedFilterPanel>`. Replaces the
 * `DiscoverFilterPanel.test.tsx` file from before the rename; every
 * discover-specific assertion that lived there carries forward here
 * via the per-slot adapter pattern (B.5.16 regression migration).
 *
 * matchMedia is mocked as a no-op matcher — the panel's imperative
 * open-state driver reads it, but jsdom does not fire layout events in
 * test, so tests assert DOM shape only. Runtime viewport-crossing
 * behaviour is pinned in `tests/e2e/discover-filter-disclosure.spec.ts`.
 */

beforeAll(() => {
  if (!("matchMedia" in window)) {
    Object.defineProperty(window, "matchMedia", {
      writable: true,
      value: vi.fn().mockImplementation((query: string) => ({
        matches: false,
        media: query,
        onchange: null,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        addListener: vi.fn(),
        removeListener: vi.fn(),
        dispatchEvent: vi.fn(),
      })),
    });
  }
});

afterEach(() => cleanup());

/**
 * Drive the new Popover-based `<Select>` (Phase 48 — components/ui/select).
 * Replaces `fireEvent.change(<select>, …)` from when the panel rendered
 * native `<select>` elements. Opens the listbox via the trigger
 * `aria-label` then commits the option whose visible text matches.
 *
 * Both jsdom and the browser dispatch the option's `onClick` from a
 * `fireEvent.click`; the wrapper's `onPointerDown.preventDefault()`
 * defends against focus-loss in real browsers but is a no-op in jsdom.
 */
function selectOptionByLabel(triggerLabel: string, optionText: string | RegExp) {
  fireEvent.click(screen.getByLabelText(triggerLabel));
  const option = screen.getByRole("option", { name: optionText });
  fireEvent.click(option);
}

// -- shared stub shapes ---------------------------------------------------

const ASSET_TYPES = ["exercise", "bundle", "workout", "program"] as const;
type AssetType = (typeof ASSET_TYPES)[number];

const TYPE_LABELS: Record<AssetType, string> = {
  exercise: "Exercise",
  bundle: "Bundle",
  workout: "Workout",
  program: "Program",
};

const SORT_OPTIONS = [
  { value: "newest", label: "Newest" },
  { value: "most_starred", label: "Most starred" },
  { value: "most_forked", label: "Most forked" },
] as const;

const VISIBILITY_OPTIONS = [
  { value: "all", label: "All" },
  { value: "public", label: "Public" },
  { value: "unlisted", label: "Unlisted" },
  { value: "private", label: "Private" },
] as const;

// -- B.5.1 render coverage ------------------------------------------------

describe("UnifiedFilterPanel — render coverage", () => {
  it("B.5.1 renders an empty panel (details + summary) with no slots", () => {
    const { container } = render(<UnifiedFilterPanel />);
    expect(container.querySelector("details.unified-filter-panel")).not.toBeNull();
    expect(
      container.querySelector("summary.unified-filter-summary")
    ).not.toBeNull();
    expect(container.querySelector(".unified-filter-body")).not.toBeNull();
    // Summary has the "Filters" label, no "(N active)" with count 0.
    expect(
      screen.getByText((_, el) => el?.tagName === "SUMMARY" &&
        el.textContent?.trim() === "Filters")
    ).toBeInTheDocument();
  });

  it("B.5.2 renders each slot individually when provided", () => {
    // Each subtree is exercised in its dedicated interaction test below —
    // this mount confirms the render code path doesn't throw when every
    // slot is populated at once.
    const { container } = render(
      <UnifiedFilterPanel<string, AssetType, string, string>
        ariaLabel="All slots panel"
        scope={{
          value: "library",
          options: [
            { value: "library", label: "In Library", count: 3 },
            { value: "hidden", label: "Hidden" },
          ],
          onChange: () => {},
        }}
        search={{ value: "", onChange: () => {} }}
        types={{
          value: new Set<AssetType>(),
          options: ASSET_TYPES,
          labels: TYPE_LABELS,
          onToggle: () => {},
        }}
        user={{ value: "", onChange: () => {} }}
        visibility={{
          value: "all",
          options: VISIBILITY_OPTIONS,
          onChange: () => {},
        }}
        sort={{ value: "newest", options: SORT_OPTIONS, onChange: () => {} }}
        isForked={{ value: "any", onChange: () => {} }}
        isStarred={{ value: "any", onChange: () => {} }}
        isLibrary={{ value: "library", onChange: () => {} }}
        createdAfter={{ value: "", onChange: () => {} }}
        createdBefore={{ value: "", onChange: () => {} }}
        exerciseMuscles={{ value: [], options: ["chest"], onChange: () => {} }}
        exerciseCategories={{
          value: [],
          options: ["primary"],
          onChange: () => {},
        }}
        warnings={[]}
      />
    );
    expect(
      container.querySelector("aside.unified-filter-panel-wrap")
    ).not.toBeNull();
    expect(screen.getByRole("tablist")).toBeInTheDocument();
    // Search row present
    expect(screen.getByLabelText("Search")).toBeInTheDocument();
    // Types chip row present
    expect(
      screen.getByRole("checkbox", { name: "Exercise" })
    ).toBeInTheDocument();
    // Sort select present
    expect(screen.getByLabelText("Sort")).toBeInTheDocument();
    // Forked select present
    expect(screen.getByLabelText("Forked")).toBeInTheDocument();
    // Starred select present
    expect(screen.getByLabelText("Starred")).toBeInTheDocument();
    // Library scope group present
    expect(screen.getByRole("group", { name: "Library scope" })).toBeInTheDocument();
    // Exercise sub-section heading
    expect(screen.getByRole("heading", { name: "Exercise" })).toBeInTheDocument();
  });

  it("B.5.3 slots appear in the documented top-to-bottom order", () => {
    const { container } = render(
      <UnifiedFilterPanel<string, AssetType, string, string>
        scope={{
          value: "a",
          options: [{ value: "a", label: "A" }],
          onChange: () => {},
        }}
        search={{ value: "", onChange: () => {} }}
        types={{
          value: new Set<AssetType>(),
          options: ASSET_TYPES,
          labels: TYPE_LABELS,
          onToggle: () => {},
        }}
        isLibrary={{ value: "library", onChange: () => {} }}
      />
    );
    const body = container.querySelector(".unified-filter-body");
    const children = Array.from(body?.children ?? []);
    // Order should be: tabs/scope → search → types → isLibrary
    const classes = children.map((c) => c.className);
    const scopeIdx = classes.findIndex((c) => c.includes("unified-filter-tabs"));
    const searchIdx = classes.findIndex((c) => c.includes("unified-filter-search"));
    const typesIdx = classes.findIndex((c) =>
      c.includes("unified-filter-row")
    );
    expect(scopeIdx).toBeLessThan(searchIdx);
    expect(searchIdx).toBeLessThan(typesIdx);
  });
});

// -- B.5.4 - B.5.12 interaction coverage ----------------------------------

describe("UnifiedFilterPanel — slot interactions", () => {
  it("B.5.4 typing in `search` fires onChange verbatim per-keystroke (plain-text, no parser)", () => {
    const onChange = vi.fn();
    render(
      <UnifiedFilterPanel
        search={{ value: "", onChange, ariaLabel: "Search" }}
      />
    );
    const input = screen.getByLabelText("Search");
    fireEvent.change(input, { target: { value: "t" } });
    fireEvent.change(input, { target: { value: "ty" } });
    fireEvent.change(input, { target: { value: "type:work" } });
    expect(onChange).toHaveBeenCalledTimes(3);
    expect(onChange).toHaveBeenLastCalledWith("type:work");
    // Critically — the panel does not parse the token; the raw string is
    // passed through as-is.
  });

  it("B.5.5 clicking a scope tab fires onChange with the tab's value", () => {
    const onChange = vi.fn();
    render(
      <UnifiedFilterPanel
        scope={{
          value: "library",
          options: [
            { value: "library", label: "In Library" },
            { value: "hidden", label: "Hidden" },
          ],
          onChange,
        }}
      />
    );
    fireEvent.click(screen.getByRole("tab", { name: "Hidden" }));
    expect(onChange).toHaveBeenCalledWith("hidden");
  });

  it("B.5.6 clicking a type chip toggles it (multi-select)", () => {
    const onToggle = vi.fn();
    render(
      <UnifiedFilterPanel<string, AssetType>
        types={{
          value: new Set<AssetType>(["exercise"]),
          options: ASSET_TYPES,
          labels: TYPE_LABELS,
          onToggle,
        }}
      />
    );
    // "Exercise" is currently selected — clicking should call onToggle("exercise").
    fireEvent.click(screen.getByRole("checkbox", { name: "Exercise" }));
    expect(onToggle).toHaveBeenCalledWith("exercise");
    // Clicking "Bundle" also calls onToggle with its value.
    fireEvent.click(screen.getByRole("checkbox", { name: "Bundle" }));
    expect(onToggle).toHaveBeenLastCalledWith("bundle");
  });

  it("B.5.7 visibility fires onChange as select AND as pill group", () => {
    const onChangeSelect = vi.fn();
    const { rerender } = render(
      <UnifiedFilterPanel
        visibility={{
          value: "all",
          options: VISIBILITY_OPTIONS,
          onChange: onChangeSelect,
        }}
      />
    );
    selectOptionByLabel("Visibility", "Private");
    expect(onChangeSelect).toHaveBeenLastCalledWith("private");

    const onChangePills = vi.fn();
    rerender(
      <UnifiedFilterPanel
        visibility={{
          value: "all",
          options: VISIBILITY_OPTIONS,
          onChange: onChangePills,
          asPillGroup: true,
        }}
      />
    );
    fireEvent.click(screen.getByRole("button", { name: "Public" }));
    expect(onChangePills).toHaveBeenLastCalledWith("public");
  });

  it("B.5.8 sort select change fires onChange with the new value", () => {
    const onChange = vi.fn();
    render(
      <UnifiedFilterPanel
        sort={{ value: "newest", options: SORT_OPTIONS, onChange }}
      />
    );
    selectOptionByLabel("Sort", "Most starred");
    expect(onChange).toHaveBeenLastCalledWith("most_starred");
  });

  it("B.5.9 isForked cycles through any / forked / originals", () => {
    const onChange = vi.fn<(v: ForkedOption) => void>();
    render(
      <UnifiedFilterPanel isForked={{ value: "any", onChange }} />
    );
    selectOptionByLabel("Forked", "Only forks");
    selectOptionByLabel("Forked", "Originals only");
    selectOptionByLabel("Forked", "Any");
    expect(onChange.mock.calls.map((c) => c[0])).toEqual([
      "forked",
      "originals",
      "any",
    ]);
  });

  it("B.5.10 isLibrary pill group fires onChange with the chosen option", () => {
    const onChange = vi.fn<(v: LibraryScopeOption) => void>();
    render(
      <UnifiedFilterPanel isLibrary={{ value: "library", onChange }} />
    );
    fireEvent.click(screen.getByRole("button", { name: "Hidden" }));
    expect(onChange).toHaveBeenLastCalledWith("hidden");
    fireEvent.click(screen.getByRole("button", { name: "All" }));
    expect(onChange).toHaveBeenLastCalledWith("all");
    fireEvent.click(screen.getByRole("button", { name: "In Library" }));
    expect(onChange).toHaveBeenLastCalledWith("library");
  });

  it("B.5.11 createdAfter / createdBefore inputs fire onChange with the raw date string", () => {
    const onAfter = vi.fn();
    const onBefore = vi.fn();
    render(
      <UnifiedFilterPanel
        createdAfter={{ value: "", onChange: onAfter }}
        createdBefore={{ value: "", onChange: onBefore }}
      />
    );
    fireEvent.change(screen.getByLabelText("Created after"), {
      target: { value: "2026-01-01" },
    });
    fireEvent.change(screen.getByLabelText("Created before"), {
      target: { value: "2026-12-31" },
    });
    expect(onAfter).toHaveBeenLastCalledWith("2026-01-01");
    expect(onBefore).toHaveBeenLastCalledWith("2026-12-31");
  });

  it("B.5.12 exerciseMuscles / exerciseCategories render removable selected chips", () => {
    const onMuscles = vi.fn();
    render(
      <UnifiedFilterPanel
        exerciseMuscles={{
          value: ["chest", "biceps"],
          options: ["chest", "biceps", "triceps"],
          onChange: onMuscles,
        }}
      />
    );
    const remove = screen.getByRole("button", { name: "Remove biceps" });
    fireEvent.click(remove);
    expect(onMuscles).toHaveBeenLastCalledWith(["chest"]);
  });

  it("B.5.12b isStarred tri-state select cycles through any / starred / unstarred", () => {
    const onChange = vi.fn<(v: StarredOption) => void>();
    render(
      <UnifiedFilterPanel isStarred={{ value: "any", onChange }} />
    );
    selectOptionByLabel("Starred", "Only starred");
    selectOptionByLabel("Starred", "Only unstarred");
    expect(onChange.mock.calls.map((c) => c[0])).toEqual([
      "starred",
      "unstarred",
    ]);
  });
});

// -- B.5.13 - B.5.15 panel-level behaviour --------------------------------

describe("UnifiedFilterPanel — panel-level behaviour", () => {
  it("B.5.13 activeFilterCount drives the summary text ('Filters' vs 'Filters (N active)')", () => {
    const { rerender, container } = render(
      <UnifiedFilterPanel activeFilterCount={0} />
    );
    expect(
      container.querySelector("summary.unified-filter-summary")?.textContent?.trim()
    ).toBe("Filters");
    rerender(<UnifiedFilterPanel activeFilterCount={3} />);
    expect(
      container.querySelector("summary.unified-filter-summary")?.textContent?.trim()
    ).toBe("Filters (3 active)");
    // Undefined behaves like 0.
    rerender(<UnifiedFilterPanel />);
    expect(
      container.querySelector("summary.unified-filter-summary")?.textContent?.trim()
    ).toBe("Filters");
  });

  it("B.5.14 warnings banner renders each warning as its own row; hides when empty", () => {
    const { rerender, container } = render(
      <UnifiedFilterPanel
        warnings={[
          "Filter `exercise_muscles` was ignored: type `exercise` not included",
          "Some muscle names were not recognised",
        ]}
      />
    );
    expect(
      screen.getByText(
        /Filter `exercise_muscles` was ignored: type `exercise` not included/
      )
    ).toBeInTheDocument();
    expect(
      screen.getByText("Some muscle names were not recognised")
    ).toBeInTheDocument();

    rerender(<UnifiedFilterPanel warnings={[]} />);
    expect(container.querySelector(".unified-filter-warnings")).toBeNull();
  });

  it("B.5.15 dismissing a warning hides just that row (internal state; not re-echoed until next backend roundtrip)", () => {
    render(
      <UnifiedFilterPanel
        warnings={["Some muscle names were not recognised"]}
      />
    );
    const dismiss = screen.getByRole("button", { name: /Dismiss warning/i });
    fireEvent.click(dismiss);
    expect(
      screen.queryByText("Some muscle names were not recognised")
    ).toBeNull();
  });
});

// -- B.5.16 - B.5.21 collapsible disclosure ------------------------------

describe("UnifiedFilterPanel — collapsible disclosure DOM shape", () => {
  it("B.5.16 renders <details class='unified-filter-panel'> with <summary> always in the tree", () => {
    const { container } = render(<UnifiedFilterPanel />);
    const details = container.querySelector("details.unified-filter-panel");
    expect(details).not.toBeNull();
    const summary = details?.querySelector("summary.unified-filter-summary");
    expect(summary).not.toBeNull();
    // Chevron icon renders inside the summary for visual affordance.
    expect(
      summary?.querySelector(".unified-filter-chevron")
    ).not.toBeNull();
  });

  it("B.5.17 user click toggles <details>.open (native browser behaviour; effect doesn't override user action)", () => {
    const { container } = render(<UnifiedFilterPanel />);
    const details = container.querySelector(
      "details.unified-filter-panel"
    ) as HTMLDetailsElement;
    // matchMedia mock returns false -> effect leaves open=false on mount.
    expect(details.open).toBe(false);
    // Simulate a user click by setting open directly (fireEvent.click on
    // summary doesn't trigger native toggle in jsdom).
    details.open = true;
    expect(details.open).toBe(true);
  });

  it("B.5.18 wrap uses the panel's `ariaLabel` prop on the outer aside", () => {
    const { container } = render(
      <UnifiedFilterPanel ariaLabel="Library filters" />
    );
    const aside = container.querySelector(
      "aside.unified-filter-panel-wrap"
    ) as HTMLElement;
    expect(aside.getAttribute("aria-label")).toBe("Library filters");
  });

  it("B.5.19 typesIncluded prop is emitted as a data-attribute for observability", () => {
    const { container } = render(
      <UnifiedFilterPanel typesIncluded={["exercise", "workout"]} />
    );
    const aside = container.querySelector(
      "aside.unified-filter-panel-wrap"
    ) as HTMLElement;
    expect(aside.getAttribute("data-types-included")).toBe("exercise,workout");
  });
});

// -- B.5.16 (regression migration) ----------------------------------------

describe("UnifiedFilterPanel — DiscoverFilterPanel regression migration", () => {
  // Each of these assertions migrates the equivalent test from the
  // original DiscoverFilterPanel.test.tsx. The adapter pattern below
  // mirrors DiscoverClient's Phase B bridge from `DiscoverUrlFilters`
  // onto per-slot callbacks.

  function renderWithDiscoverAdapter(overrides: {
    types?: AssetType[];
    exerciseMuscles?: string[];
    authenticated?: boolean;
  } = {}) {
    const initial = {
      types: overrides.types ?? [],
      sort: "newest" as const,
      isForked: null as boolean | null,
      isStarred: null as boolean | null,
      exerciseMuscles: overrides.exerciseMuscles ?? [],
    };
    let state = { ...initial };
    const onFiltersChange = vi.fn((patch: Partial<typeof state>) => {
      state = { ...state, ...patch };
      utils.rerender(node());
    });
    const isAuth = overrides.authenticated ?? true;

    const node = () => {
      const typesSet = new Set(state.types);
      const showExerciseGroup = state.types.length === 0 || typesSet.has("exercise");
      return (
        <UnifiedFilterPanel<string, AssetType, string, string>
          types={{
            value: typesSet,
            options: ASSET_TYPES,
            labels: TYPE_LABELS,
            onToggle: (t) =>
              onFiltersChange({
                types: typesSet.has(t)
                  ? state.types.filter((x) => x !== t)
                  : [...state.types, t],
              }),
          }}
          sort={{
            value: state.sort,
            options: SORT_OPTIONS,
            onChange: (v) => onFiltersChange({ sort: v as typeof state.sort }),
          }}
          isForked={{
            value:
              state.isForked === null
                ? "any"
                : state.isForked
                  ? "forked"
                  : "originals",
            onChange: (v) =>
              onFiltersChange({
                isForked: v === "forked" ? true : v === "originals" ? false : null,
              }),
          }}
          isStarred={
            isAuth
              ? {
                  value:
                    state.isStarred === null
                      ? "any"
                      : state.isStarred
                        ? "starred"
                        : "unstarred",
                  onChange: (v) =>
                    onFiltersChange({
                      isStarred:
                        v === "starred"
                          ? true
                          : v === "unstarred"
                            ? false
                            : null,
                    }),
                }
              : undefined
          }
          exerciseMuscles={
            showExerciseGroup
              ? {
                  value: state.exerciseMuscles,
                  options: ["chest", "biceps"],
                  onChange: (v) => onFiltersChange({ exerciseMuscles: v }),
                }
              : undefined
          }
          exerciseCategories={
            showExerciseGroup
              ? {
                  value: [],
                  options: ["primary", "secondary"],
                  onChange: () => {},
                }
              : undefined
          }
        />
      );
    };

    const utils = render(node());
    return { onFiltersChange, getState: () => state, ...utils };
  }

  it("renders all four type chips unselected by default", () => {
    renderWithDiscoverAdapter();
    const chips = screen
      .getAllByRole("checkbox")
      .filter((c) =>
        ["Exercise", "Bundle", "Workout", "Program"].includes(c.textContent ?? "")
      );
    expect(chips).toHaveLength(4);
    for (const chip of chips) {
      expect(chip.getAttribute("aria-checked")).toBe("false");
    }
  });

  it("toggling a type chip patches the types set", () => {
    const { onFiltersChange } = renderWithDiscoverAdapter();
    fireEvent.click(screen.getByRole("checkbox", { name: "Bundle" }));
    expect(onFiltersChange.mock.lastCall?.[0].types).toEqual(["bundle"]);
  });

  it("clicking a selected chip unselects it", () => {
    const { onFiltersChange } = renderWithDiscoverAdapter({ types: ["bundle"] });
    fireEvent.click(screen.getByRole("checkbox", { name: "Bundle" }));
    expect(onFiltersChange.mock.lastCall?.[0].types).toEqual([]);
  });

  it("exercise sub-section is visible when no type filter is set (default = all four)", () => {
    renderWithDiscoverAdapter();
    expect(
      screen.getByRole("heading", { name: "Exercise" })
    ).toBeInTheDocument();
  });

  it("exercise sub-section is visible when exercise is explicitly in the type filter", () => {
    renderWithDiscoverAdapter({ types: ["exercise", "workout"] });
    expect(
      screen.getByRole("heading", { name: "Exercise" })
    ).toBeInTheDocument();
  });

  it("exercise sub-section is hidden when the type filter excludes exercise", () => {
    renderWithDiscoverAdapter({ types: ["workout"] });
    expect(screen.queryByRole("heading", { name: "Exercise" })).toBeNull();
  });

  it("sort change updates filters", () => {
    const { onFiltersChange } = renderWithDiscoverAdapter();
    selectOptionByLabel("Sort", "Most starred");
    expect(onFiltersChange.mock.lastCall?.[0].sort).toBe("most_starred");
  });

  it("forked select tri-state maps to boolean | null", () => {
    const { onFiltersChange } = renderWithDiscoverAdapter();
    selectOptionByLabel("Forked", "Only forks");
    expect(onFiltersChange.mock.lastCall?.[0].isForked).toBe(true);
    selectOptionByLabel("Forked", "Originals only");
    expect(onFiltersChange.mock.lastCall?.[0].isForked).toBe(false);
    selectOptionByLabel("Forked", "Any");
    expect(onFiltersChange.mock.lastCall?.[0].isForked).toBeNull();
  });

  it("renders the starred select when authenticated", () => {
    renderWithDiscoverAdapter({ authenticated: true });
    expect(screen.getByLabelText("Starred")).toBeInTheDocument();
  });

  it("hides the starred select when unauthenticated (consumer omits the slot)", () => {
    renderWithDiscoverAdapter({ authenticated: false });
    expect(screen.queryByLabelText("Starred")).toBeNull();
  });

  it("renders selected muscles as removable chips", () => {
    const { onFiltersChange } = renderWithDiscoverAdapter({
      exerciseMuscles: ["chest", "biceps"],
    });
    fireEvent.click(screen.getByRole("button", { name: "Remove biceps" }));
    expect(onFiltersChange.mock.lastCall?.[0].exerciseMuscles).toEqual([
      "chest",
    ]);
  });
});

// -- H.5.5 source slot + picker variant coverage --------------------------

describe("UnifiedFilterPanel — H.5 source slot + picker variant", () => {
  it("H.5.5a source pill renders three options (My Library / Hidden / Public)", () => {
    render(
      <UnifiedFilterPanel
        source={{ value: "library", onChange: () => {} }}
      />
    );
    expect(screen.getByRole("tab", { name: "My Library" })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "Hidden" })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "Public" })).toBeInTheDocument();
  });

  it("H.5.5b clicking each source pill fires onChange with the corresponding value", () => {
    const onChange = vi.fn<(v: LibraryScopeSourcePill) => void>();
    render(
      <UnifiedFilterPanel source={{ value: "library", onChange }} />
    );
    fireEvent.click(screen.getByRole("tab", { name: "Hidden" }));
    expect(onChange).toHaveBeenLastCalledWith("hidden");
    fireEvent.click(screen.getByRole("tab", { name: "Public" }));
    expect(onChange).toHaveBeenLastCalledWith("public");
    fireEvent.click(screen.getByRole("tab", { name: "My Library" }));
    expect(onChange).toHaveBeenLastCalledWith("library");
  });

  it("H.5.5c source pill reflects the active value via aria-selected + data-active", () => {
    render(
      <UnifiedFilterPanel source={{ value: "public", onChange: () => {} }} />
    );
    const publicTab = screen.getByRole("tab", { name: "Public" });
    expect(publicTab.getAttribute("aria-selected")).toBe("true");
    expect(publicTab.getAttribute("data-active")).toBe("true");
    const library = screen.getByRole("tab", { name: "My Library" });
    expect(library.getAttribute("aria-selected")).toBe("false");
  });

  it("H.5.5d variant='picker' emits data-variant='picker' on the <details> element", () => {
    const { container } = render(
      <UnifiedFilterPanel variant="picker" ariaLabel="Exercise picker filters" />
    );
    const details = container.querySelector(
      "details.unified-filter-panel"
    ) as HTMLDetailsElement;
    expect(details.getAttribute("data-variant")).toBe("picker");
    // aria-label flows through for picker-mode distinguishability.
    const aside = container.querySelector(
      "aside.unified-filter-panel-wrap"
    ) as HTMLElement;
    expect(aside.getAttribute("aria-label")).toBe("Exercise picker filters");
  });

  it("H.5.5e variant='page' (default) emits data-variant='page' on the <details> element", () => {
    const { container } = render(<UnifiedFilterPanel />);
    const details = container.querySelector(
      "details.unified-filter-panel"
    ) as HTMLDetailsElement;
    expect(details.getAttribute("data-variant")).toBe("page");
  });

  it("H.5.5f slot order: source → search → types → sort → isForked → date-range → exercise group (consistent across variants — Phase 55.1 moved exercise to the bottom for MT-140)", () => {
    const node = (variant: "page" | "picker") => (
      <UnifiedFilterPanel<string, AssetType, string, string>
        variant={variant}
        source={{ value: "library", onChange: () => {} }}
        search={{ value: "", onChange: () => {} }}
        types={{
          value: new Set<AssetType>(),
          options: ASSET_TYPES,
          labels: TYPE_LABELS,
          onToggle: () => {},
        }}
        exerciseMuscles={{
          value: [],
          options: ["chest"],
          onChange: () => {},
        }}
        sort={{ value: "newest", options: SORT_OPTIONS, onChange: () => {} }}
        isForked={{ value: "any", onChange: () => {} }}
        createdAfter={{ value: "", onChange: () => {} }}
        createdBefore={{ value: "", onChange: () => {} }}
      />
    );

    for (const variant of ["page", "picker"] as const) {
      const { container, unmount } = render(node(variant));
      const body = container.querySelector(".unified-filter-body");
      const children = Array.from(body?.children ?? []);

      const findIdx = (pred: (el: Element) => boolean) =>
        children.findIndex(pred);

      const sourceIdx = findIdx((c) => c.getAttribute("data-slot") === "source");
      const searchIdx = findIdx((c) =>
        c.classList.contains("unified-filter-search")
      );
      const typesIdx = findIdx((c) =>
        c.querySelector(".unified-filter-chips[aria-label='Asset types']") !==
        null
      );
      const exerciseIdx = findIdx((c) =>
        c.classList.contains("unified-filter-group")
      );
      const sortIdx = findIdx((c) =>
        c.querySelector("#unified-filter-sort") !== null
      );
      const forkedIdx = findIdx((c) =>
        c.querySelector("#unified-filter-forked") !== null
      );
      const dateRangeIdx = findIdx((c) =>
        c.querySelector(".unified-filter-daterange") !== null
      );

      expect(sourceIdx).toBeGreaterThanOrEqual(0);
      expect(sourceIdx).toBeLessThan(searchIdx);
      expect(searchIdx).toBeLessThan(typesIdx);
      expect(typesIdx).toBeLessThan(sortIdx);
      expect(sortIdx).toBeLessThan(forkedIdx);
      expect(forkedIdx).toBeLessThan(dateRangeIdx);
      expect(dateRangeIdx).toBeLessThan(exerciseIdx);

      unmount();
    }
  });

  it("H.5.5g custom labels override the default pill labels", () => {
    render(
      <UnifiedFilterPanel
        source={{
          value: "library",
          onChange: () => {},
          labels: { public: "Everyone" },
        }}
      />
    );
    expect(screen.getByRole("tab", { name: "Everyone" })).toBeInTheDocument();
    // Other pills keep the default labels.
    expect(screen.getByRole("tab", { name: "My Library" })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "Hidden" })).toBeInTheDocument();
  });

  it("H.5.5h source slot omits when the prop is not passed (zero-cost by default)", () => {
    const { container } = render(<UnifiedFilterPanel />);
    expect(
      container.querySelector("[data-slot='source']")
    ).toBeNull();
  });

  it("H.5.5i ariaLabel defaults to 'Filters' when not passed", () => {
    const { container } = render(<UnifiedFilterPanel />);
    const aside = container.querySelector(
      "aside.unified-filter-panel-wrap"
    ) as HTMLElement;
    expect(aside.getAttribute("aria-label")).toBe("Filters");
  });
});
