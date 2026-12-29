import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, fireEvent, cleanup } from "@testing-library/react";
import { AtomicMuscleTable } from "@/components/stats/AtomicMuscleTable";
import type { MuscleVolumeEntry } from "@/lib/api/stats";

const SAMPLE: MuscleVolumeEntry[] = [
  {
    muscle_id: 1,
    muscle_name: "Middle chest",
    muscle_display_name: "Middle chest (pectoralis major sternal head)",
    muscle_group_id: 100,
    muscle_group_name: "Chest",
    muscle_group_display_name: "Chest (pectoralis)",
    svg_region_id: "chest",
    weighted_volume: 1500,
    raw_volume: 1500,
  },
  {
    muscle_id: 2,
    muscle_name: "Upper chest",
    muscle_display_name: "Upper chest (pectoralis major clavicular head)",
    muscle_group_id: 100,
    muscle_group_name: "Chest",
    muscle_group_display_name: "Chest (pectoralis)",
    svg_region_id: "chest",
    weighted_volume: 500,
    raw_volume: 500,
  },
  {
    muscle_id: 3,
    muscle_name: "Rectus femoris",
    muscle_display_name: "Rectus femoris (rectus femoris)",
    muscle_group_id: 200,
    muscle_group_name: "Quads",
    muscle_group_display_name: "Quads (quadriceps femoris)",
    svg_region_id: "quads",
    weighted_volume: 900,
    raw_volume: 900,
  },
];

afterEach(() => {
  cleanup();
});

describe("AtomicMuscleTable", () => {
  it("renders atomic muscle rows with group chip badges", () => {
    render(
      <AtomicMuscleTable
        muscleVolumeData={SAMPLE}
        sort="volume_desc"
        onSortChange={vi.fn()}
      />,
    );
    // Rows by muscle name.
    expect(screen.getByText("Middle chest")).toBeInTheDocument();
    expect(screen.getByText("Upper chest")).toBeInTheDocument();
    expect(screen.getByText("Rectus femoris")).toBeInTheDocument();
    // Group chip badges (buttons) — one per row.
    const chips = screen.getAllByRole("button", {
      name: /Filter to .* group/,
    });
    expect(chips.length).toBe(3);
  });

  it("sorts volume desc by default", () => {
    render(
      <AtomicMuscleTable
        muscleVolumeData={SAMPLE}
        sort="volume_desc"
        onSortChange={vi.fn()}
      />,
    );
    const rows = screen
      .getAllByRole("listitem")
      .map((li) => li.querySelector(".atomic-muscle-row-name")?.textContent);
    // Middle chest (1500) → Rectus femoris (900) → Upper chest (500).
    expect(rows).toEqual(["Middle chest", "Rectus femoris", "Upper chest"]);
  });

  it("sorts volume asc when requested", () => {
    render(
      <AtomicMuscleTable
        muscleVolumeData={SAMPLE}
        sort="volume_asc"
        onSortChange={vi.fn()}
      />,
    );
    const rows = screen
      .getAllByRole("listitem")
      .map((li) => li.querySelector(".atomic-muscle-row-name")?.textContent);
    expect(rows).toEqual(["Upper chest", "Rectus femoris", "Middle chest"]);
  });

  it("sorts alphabetically when requested", () => {
    render(
      <AtomicMuscleTable
        muscleVolumeData={SAMPLE}
        sort="alphabetical"
        onSortChange={vi.fn()}
      />,
    );
    const rows = screen
      .getAllByRole("listitem")
      .map((li) => li.querySelector(".atomic-muscle-row-name")?.textContent);
    expect(rows).toEqual(["Middle chest", "Rectus femoris", "Upper chest"]);
  });

  it("filters rows to the chosen group when filterGroupId is set", () => {
    render(
      <AtomicMuscleTable
        muscleVolumeData={SAMPLE}
        sort="volume_desc"
        onSortChange={vi.fn()}
        filterGroupId={100}
        filterGroupName="Chest"
      />,
    );
    const rows = screen
      .getAllByRole("listitem")
      .map((li) => li.querySelector(".atomic-muscle-row-name")?.textContent);
    expect(rows).toEqual(["Middle chest", "Upper chest"]);
    // Filter badge surfaces the group name.
    expect(screen.getByText(/Filtered to Chest/)).toBeInTheDocument();
  });

  it("chip click fires onGroupFilter with the row's group", () => {
    const onGroupFilter = vi.fn();
    render(
      <AtomicMuscleTable
        muscleVolumeData={SAMPLE}
        sort="volume_desc"
        onSortChange={vi.fn()}
        onGroupFilter={onGroupFilter}
      />,
    );
    const quadsChip = screen.getByRole("button", {
      name: "Filter to Quads group",
    });
    fireEvent.click(quadsChip);
    expect(onGroupFilter).toHaveBeenCalledWith(200, "Quads");
  });

  it("preserves the user's sort selection across chip clicks (parent-owned state)", () => {
    const onSortChange = vi.fn();
    const onGroupFilter = vi.fn();
    const { rerender } = render(
      <AtomicMuscleTable
        muscleVolumeData={SAMPLE}
        sort="alphabetical"
        onSortChange={onSortChange}
        onGroupFilter={onGroupFilter}
      />,
    );
    // Click a chip — parent would flip the filter state and re-render.
    const chestChips = screen.getAllByRole("button", {
      name: "Filter to Chest group",
    });
    fireEvent.click(chestChips[0]);
    expect(onGroupFilter).toHaveBeenCalledWith(100, "Chest");

    // Parent re-renders with the filter on AND the same sort. The sort
    // control should NOT have been called (parent didn't change it).
    rerender(
      <AtomicMuscleTable
        muscleVolumeData={SAMPLE}
        sort="alphabetical"
        onSortChange={onSortChange}
        onGroupFilter={onGroupFilter}
        filterGroupId={100}
        filterGroupName="Chest"
      />,
    );
    const rows = screen
      .getAllByRole("listitem")
      .map((li) => li.querySelector(".atomic-muscle-row-name")?.textContent);
    expect(rows).toEqual(["Middle chest", "Upper chest"]);
    expect(onSortChange).not.toHaveBeenCalled();
  });

  it("clear-filter button calls onClearGroupFilter", () => {
    const onClearGroupFilter = vi.fn();
    render(
      <AtomicMuscleTable
        muscleVolumeData={SAMPLE}
        sort="volume_desc"
        onSortChange={vi.fn()}
        filterGroupId={100}
        filterGroupName="Chest"
        onClearGroupFilter={onClearGroupFilter}
      />,
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Clear Chest filter" }),
    );
    expect(onClearGroupFilter).toHaveBeenCalled();
  });

  it("renders empty-state copy when no rows", () => {
    render(
      <AtomicMuscleTable
        muscleVolumeData={[]}
        sort="volume_desc"
        onSortChange={vi.fn()}
      />,
    );
    expect(
      screen.getByText(/No atomic muscle volume to show/),
    ).toBeInTheDocument();
  });
});
