import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, cleanup, fireEvent } from "@testing-library/react";

vi.mock("@/lib/hooks/useLookups", () => ({
  useMuscles: vi.fn(),
  useMuscleGroups: vi.fn(),
  useCategories: vi.fn(),
}));

import { ExerciseMuscleSelector } from "@/components/exercises/ExerciseMuscleSelector";
import {
  useCategories,
  useMuscleGroups,
  useMuscles,
} from "@/lib/hooks/useLookups";

// Feature 04 muscle-hierarchy schema: atomic muscles live under groups.
const SAMPLE_GROUPS = [
  {
    id: 10,
    name: "Arms",
    latin_name: "brachium",
    display_name: "Arms (brachium)",
    svg_region_id: "arms",
    sort_order: 0,
  },
  {
    id: 20,
    name: "Legs",
    latin_name: "crura",
    display_name: "Legs (crura)",
    svg_region_id: "legs",
    sort_order: 1,
  },
];

const SAMPLE_MUSCLES = [
  {
    id: 1,
    name: "Biceps long head",
    latin_name: "biceps brachii caput longum",
    display_name: "Biceps long head (biceps brachii caput longum)",
    sort_order: 0,
    muscle_group_id: 10,
    muscle_group: {
      id: 10,
      name: "Arms",
      display_name: "Arms (brachium)",
      svg_region_id: "arms",
    },
  },
  {
    id: 2,
    name: "Triceps long head",
    latin_name: "triceps brachii caput longum",
    display_name: "Triceps long head (triceps brachii caput longum)",
    sort_order: 1,
    muscle_group_id: 10,
    muscle_group: {
      id: 10,
      name: "Arms",
      display_name: "Arms (brachium)",
      svg_region_id: "arms",
    },
  },
  {
    id: 3,
    name: "Rectus femoris",
    latin_name: "rectus femoris",
    display_name: "Rectus femoris (rectus femoris)",
    sort_order: 0,
    muscle_group_id: 20,
    muscle_group: {
      id: 20,
      name: "Legs",
      display_name: "Legs (crura)",
      svg_region_id: "legs",
    },
  },
];

const SAMPLE_CATEGORIES = [
  { id: 1, name: "primary" },
  { id: 2, name: "secondary" },
  { id: 3, name: "stabilizer" },
];

function mockLookups() {
  vi.mocked(useMuscles).mockReturnValue({
    data: SAMPLE_MUSCLES,
    isLoading: false,
    isError: false,
  } as never);
  vi.mocked(useMuscleGroups).mockReturnValue({
    data: SAMPLE_GROUPS,
    isLoading: false,
    isError: false,
  } as never);
  vi.mocked(useCategories).mockReturnValue({
    data: SAMPLE_CATEGORIES,
    isLoading: false,
    isError: false,
  } as never);
}

describe("ExerciseMuscleSelector", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockLookups();
  });

  afterEach(() => {
    cleanup();
  });

  it("lists every muscle grouped by its muscle group", () => {
    render(<ExerciseMuscleSelector value={[]} onChange={vi.fn()} />);
    // "Select all <Group>" row surfaces the group name.
    expect(
      screen.getByRole("checkbox", { name: "Select all Arms muscles" })
    ).toBeInTheDocument();
    expect(
      screen.getByRole("checkbox", { name: "Select all Legs muscles" })
    ).toBeInTheDocument();
    // Every atomic muscle is rendered.
    expect(screen.getByText("Biceps long head")).toBeInTheDocument();
    expect(screen.getByText("Triceps long head")).toBeInTheDocument();
    expect(screen.getByText("Rectus femoris")).toBeInTheDocument();
    // Empty-state placeholder when nothing selected.
    expect(screen.getByText(/No muscles selected yet/)).toBeInTheDocument();
  });

  it("filters muscles by the search term (atomic match)", () => {
    render(<ExerciseMuscleSelector value={[]} onChange={vi.fn()} />);
    fireEvent.change(screen.getByLabelText("Search muscles or groups"), {
      target: { value: "rectus" },
    });
    expect(screen.getByText("Rectus femoris")).toBeInTheDocument();
    expect(screen.queryByText("Biceps long head")).not.toBeInTheDocument();
  });

  it("filters by group name — surfaces every muscle in the matching group", () => {
    render(<ExerciseMuscleSelector value={[]} onChange={vi.fn()} />);
    fireEvent.change(screen.getByLabelText("Search muscles or groups"), {
      target: { value: "arms" },
    });
    expect(screen.getByText("Biceps long head")).toBeInTheDocument();
    expect(screen.getByText("Triceps long head")).toBeInTheDocument();
    expect(screen.queryByText("Rectus femoris")).not.toBeInTheDocument();
  });

  it("adds a muscle with the default primary category when clicked", () => {
    const onChange = vi.fn();
    render(<ExerciseMuscleSelector value={[]} onChange={onChange} />);
    fireEvent.click(
      screen.getByRole("button", { name: /Biceps long head/ })
    );
    expect(onChange).toHaveBeenCalledWith([
      { muscle_id: 1, category_id: 1 },
    ]);
  });

  it("'Select all <Group>' checkbox adds every muscle in that group at primary", () => {
    const onChange = vi.fn();
    render(<ExerciseMuscleSelector value={[]} onChange={onChange} />);
    fireEvent.click(
      screen.getByRole("checkbox", { name: "Select all Arms muscles" })
    );
    expect(onChange).toHaveBeenCalledWith([
      { muscle_id: 1, category_id: 1 },
      { muscle_id: 2, category_id: 1 },
    ]);
  });

  it("'Select all <Group>' skips muscles already selected so existing categories are preserved", () => {
    const onChange = vi.fn();
    render(
      <ExerciseMuscleSelector
        value={[{ muscle_id: 1, category_id: 3 }]}
        onChange={onChange}
      />
    );
    fireEvent.click(
      screen.getByRole("checkbox", { name: "Select all Arms muscles" })
    );
    expect(onChange).toHaveBeenCalledWith([
      { muscle_id: 1, category_id: 3 }, // preserved, not overwritten
      { muscle_id: 2, category_id: 1 },
    ]);
  });

  it("'Select all <Group>' unchecks when every muscle in the group is already selected — drops them all", () => {
    const onChange = vi.fn();
    render(
      <ExerciseMuscleSelector
        value={[
          { muscle_id: 1, category_id: 1 },
          { muscle_id: 2, category_id: 2 },
        ]}
        onChange={onChange}
      />
    );
    fireEvent.click(
      screen.getByRole("checkbox", { name: "Select all Arms muscles" })
    );
    expect(onChange).toHaveBeenCalledWith([]);
  });

  it("renders selected muscles as chips with their group badge", () => {
    render(
      <ExerciseMuscleSelector
        value={[{ muscle_id: 1, category_id: 2 }]}
        onChange={vi.fn()}
      />
    );
    expect(
      screen.getByRole("button", { name: "Remove Biceps long head" })
    ).toBeInTheDocument();
    // Group badge inside the chip.
    const chips = screen.getAllByText("Arms");
    // One of the "Arms" occurrences is the chip badge (the others are group
    // headers). Chip badge uses class `muscle-selector-chip-group`.
    const chipBadge = chips.find((el) =>
      el.className.includes("muscle-selector-chip-group")
    );
    expect(chipBadge).toBeTruthy();
  });

  it("removes a selected muscle when the chip's remove button is clicked", () => {
    const onChange = vi.fn();
    render(
      <ExerciseMuscleSelector
        value={[
          { muscle_id: 1, category_id: 1 },
          { muscle_id: 2, category_id: 2 },
        ]}
        onChange={onChange}
      />
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Remove Biceps long head" })
    );
    expect(onChange).toHaveBeenCalledWith([{ muscle_id: 2, category_id: 2 }]);
  });

  it("changes the category when the chip's select changes", () => {
    const onChange = vi.fn();
    render(
      <ExerciseMuscleSelector
        value={[{ muscle_id: 1, category_id: 1 }]}
        onChange={onChange}
      />
    );
    // Phase 57.5 — chip dropdown is the canonical `<Select>`. Open the
    // trigger via its scoped aria-label, then click the option.
    const trigger = screen.getByRole("combobox", {
      name: "Category for Biceps long head",
    });
    fireEvent.click(trigger);
    fireEvent.click(screen.getByRole("option", { name: "stabilizer" }));
    expect(onChange).toHaveBeenCalledWith([
      { muscle_id: 1, category_id: 3 },
    ]);
  });

  it("does not add the same muscle twice", () => {
    const onChange = vi.fn();
    render(
      <ExerciseMuscleSelector
        value={[{ muscle_id: 1, category_id: 1 }]}
        onChange={onChange}
      />
    );
    const listItem = screen.getByRole("button", {
      name: /Biceps long head/,
      pressed: true,
    });
    fireEvent.click(listItem);
    expect(onChange).not.toHaveBeenCalled();
  });

  it("disables interaction when the disabled prop is set", () => {
    render(
      <ExerciseMuscleSelector
        value={[{ muscle_id: 1, category_id: 1 }]}
        onChange={vi.fn()}
        disabled
      />
    );
    expect(
      screen.getByLabelText("Search muscles or groups")
    ).toBeDisabled();
    expect(
      screen.getByLabelText("Category for Biceps long head")
    ).toBeDisabled();
    expect(
      screen.getByRole("button", { name: "Remove Biceps long head" })
    ).toBeDisabled();
  });
});
