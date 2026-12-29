import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import { render, screen, cleanup, fireEvent } from "@testing-library/react";
import { SetLogger } from "@/components/log/SetLogger";
import type { LogSessionExercise } from "@/components/log/session";
import { WEIGHT_UNIT_STORAGE_KEY } from "@/lib/hooks/useWeightUnit";

function makeExercise(overrides: Partial<LogSessionExercise> = {}): LogSessionExercise {
  return {
    orderIndex: 0,
    rowId: "ex-a",
    workoutBlockExerciseUuid: "ex-a",
    exerciseId: 1,
    exerciseName: "Bench Press",
    contextLabel: "Block 1 · Straight set · 3×",
    targetRepRangeMin: 8,
    targetRepRangeMax: 12,
    targetSetCount: 3,
    sets: [
      { rowId: "s-0", setIndex: 0, reps: null, weightKg: null, rir: null },
      { rowId: "s-1", setIndex: 1, reps: 8, weightKg: 80, rir: 2 },
      { rowId: "s-2", setIndex: 2, reps: null, weightKg: null, rir: null },
    ],
    ...overrides,
  };
}

describe("SetLogger", () => {
  beforeEach(() => {
    // Default to kg for a stable test baseline
    window.localStorage.setItem(WEIGHT_UNIT_STORAGE_KEY, "kg");
  });

  afterEach(() => {
    cleanup();
    window.localStorage.removeItem(WEIGHT_UNIT_STORAGE_KEY);
  });

  it("renders the exercise title, context, target range, and set rows", () => {
    render(
      <SetLogger
        exercise={makeExercise()}
        exerciseIndex={0}
        onSetChange={vi.fn()}
        onAddSet={vi.fn()}
        onRemoveSet={vi.fn()}
      />,
    );
    expect(screen.getByText("Bench Press")).toBeInTheDocument();
    expect(screen.getByText("Block 1 · Straight set · 3×")).toBeInTheDocument();
    expect(screen.getByText(/Target: 8–12 reps/)).toBeInTheDocument();
    // three rows
    const repsInputs = screen.getAllByLabelText(/Reps for set/);
    expect(repsInputs).toHaveLength(3);
    // filled row
    expect(screen.getByLabelText("Reps for set 2")).toHaveValue(8);
  });

  it("shows the weight unit label in the column header and aria", () => {
    render(
      <SetLogger
        exercise={makeExercise()}
        exerciseIndex={0}
        onSetChange={vi.fn()}
        onAddSet={vi.fn()}
        onRemoveSet={vi.fn()}
      />,
    );
    expect(screen.getByText("Weight (kg)")).toBeInTheDocument();
    const weightInput = screen.getByLabelText("Weight for set 1 in kg");
    expect(weightInput).toBeInTheDocument();
  });

  it("fires onSetChange with parsed reps on input change", () => {
    const onSetChange = vi.fn();
    render(
      <SetLogger
        exercise={makeExercise()}
        exerciseIndex={3}
        onSetChange={onSetChange}
        onAddSet={vi.fn()}
        onRemoveSet={vi.fn()}
      />,
    );
    const input = screen.getByLabelText("Reps for set 1");
    fireEvent.change(input, { target: { value: "12" } });
    expect(onSetChange).toHaveBeenCalledWith(3, 0, { reps: 12 });
  });

  it("converts weight input to kg using the weight unit hook", () => {
    const onSetChange = vi.fn();
    // Flip to lbs before render so useSyncExternalStore picks it up
    window.localStorage.setItem(WEIGHT_UNIT_STORAGE_KEY, "lbs");
    window.dispatchEvent(new Event("weight-unit:changed"));
    render(
      <SetLogger
        exercise={makeExercise()}
        exerciseIndex={0}
        onSetChange={onSetChange}
        onAddSet={vi.fn()}
        onRemoveSet={vi.fn()}
      />,
    );
    const input = screen.getByLabelText("Weight for set 1 in lbs");
    fireEvent.change(input, { target: { value: "220" } });
    // 220 lbs ≈ 99.79 kg
    expect(onSetChange).toHaveBeenCalled();
    const last = onSetChange.mock.calls[0];
    expect(last[0]).toBe(0); // exerciseIndex
    expect(last[1]).toBe(0); // setIndex
    expect(last[2].weightKg).toBeDefined();
    expect(last[2].weightKg).toBeGreaterThan(99);
    expect(last[2].weightKg).toBeLessThan(100);
  });

  it("renders stored kg as display unit (fromKg)", () => {
    window.localStorage.setItem(WEIGHT_UNIT_STORAGE_KEY, "lbs");
    window.dispatchEvent(new Event("weight-unit:changed"));
    render(
      <SetLogger
        exercise={makeExercise()}
        exerciseIndex={0}
        onSetChange={vi.fn()}
        onAddSet={vi.fn()}
        onRemoveSet={vi.fn()}
      />,
    );
    // Row 2 has 80 kg which is ~176.37 lbs → rounded to 2 decimals
    const weightInput2 = screen.getByLabelText(
      "Weight for set 2 in lbs",
    ) as HTMLInputElement;
    // Accept either "176.37" or very close value depending on rounding
    expect(Number(weightInput2.value)).toBeGreaterThan(176);
    expect(Number(weightInput2.value)).toBeLessThan(177);
  });

  it("empty input clears weight to null", () => {
    const onSetChange = vi.fn();
    render(
      <SetLogger
        exercise={makeExercise()}
        exerciseIndex={0}
        onSetChange={onSetChange}
        onAddSet={vi.fn()}
        onRemoveSet={vi.fn()}
      />,
    );
    const input = screen.getByLabelText("Weight for set 2 in kg");
    fireEvent.change(input, { target: { value: "" } });
    expect(onSetChange).toHaveBeenCalledWith(0, 1, { weightKg: null });
  });

  it("Add set button calls onAddSet with the exercise index", () => {
    const onAddSet = vi.fn();
    render(
      <SetLogger
        exercise={makeExercise()}
        exerciseIndex={5}
        onSetChange={vi.fn()}
        onAddSet={onAddSet}
        onRemoveSet={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: /add set/i }));
    expect(onAddSet).toHaveBeenCalledWith(5);
  });

  it("Remove button calls onRemoveSet with the row index", () => {
    const onRemoveSet = vi.fn();
    render(
      <SetLogger
        exercise={makeExercise()}
        exerciseIndex={2}
        onSetChange={vi.fn()}
        onAddSet={vi.fn()}
        onRemoveSet={onRemoveSet}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: /remove set 3/i }));
    expect(onRemoveSet).toHaveBeenCalledWith(2, 2);
  });

  it("disabled mode disables all inputs and buttons", () => {
    render(
      <SetLogger
        exercise={makeExercise()}
        exerciseIndex={0}
        disabled
        onSetChange={vi.fn()}
        onAddSet={vi.fn()}
        onRemoveSet={vi.fn()}
      />,
    );
    const repsInputs = screen.getAllByLabelText(/Reps for set/);
    repsInputs.forEach((el) => expect(el).toBeDisabled());
    expect(screen.getByRole("button", { name: /add set/i })).toBeDisabled();
  });
});
