import { describe, it, expect, afterEach, vi } from "vitest";
import { render, screen, cleanup, fireEvent } from "@testing-library/react";
import { Select } from "@/components/ui/select";

afterEach(() => {
  cleanup();
});

const OPTIONS = [
  { value: "volume_desc", label: "Sort: Volume ↓" },
  { value: "volume_asc", label: "Sort: Volume ↑" },
  { value: "alphabetical", label: "Sort: Alphabetical" },
] as const;

const VISIBILITY_OPTIONS = [
  { value: "1", label: "Public" },
  { value: "2", label: "Unlisted" },
  { value: "3", label: "Private" },
] as const;

describe("Select (canonical Radix wrapper)", () => {
  it("renders the trigger with the current value's label", () => {
    render(
      <Select
        options={OPTIONS}
        value="volume_desc"
        onValueChange={() => {}}
        aria-label="Sort"
      />,
    );
    // Radix Select.Value renders the option label inside the trigger when
    // a value is set. The trigger has `role="combobox"`.
    const trigger = screen.getByRole("combobox", { name: "Sort" });
    expect(trigger).toBeInTheDocument();
    expect(trigger.textContent).toContain("Sort: Volume ↓");
  });

  it("forwards aria-label and id to the trigger", () => {
    render(
      <Select
        id="atomic-sort"
        options={OPTIONS}
        value="alphabetical"
        onValueChange={() => {}}
        aria-label="Sort atomic muscles"
      />,
    );
    const trigger = screen.getByRole("combobox", {
      name: "Sort atomic muscles",
    });
    expect(trigger.getAttribute("id")).toBe("atomic-sort");
  });

  it("disables the trigger when disabled prop is set", () => {
    render(
      <Select
        options={OPTIONS}
        value="volume_desc"
        onValueChange={() => {}}
        aria-label="Sort"
        disabled
      />,
    );
    const trigger = screen.getByRole("combobox", { name: "Sort" });
    expect(trigger).toBeDisabled();
  });

  it("renders the placeholder when value matches no option", () => {
    render(
      <Select
        options={OPTIONS}
        value={"" as unknown as (typeof OPTIONS)[number]["value"]}
        onValueChange={() => {}}
        placeholder="Pick one"
        aria-label="Sort"
      />,
    );
    const trigger = screen.getByRole("combobox", { name: "Sort" });
    expect(trigger.textContent).toContain("Pick one");
  });
});

describe("Select — valueType=\"number\"", () => {
  it("matches the selected option when value is passed as a number", () => {
    render(
      <Select
        valueType="number"
        options={VISIBILITY_OPTIONS}
        value={2}
        onValueChange={() => {}}
        aria-label="Visibility"
      />,
    );
    const trigger = screen.getByRole("combobox", { name: "Visibility" });
    expect(trigger.textContent).toContain("Unlisted");
  });

  it("falls back to placeholder when value is the empty-state sentinel \"\"", () => {
    render(
      <Select
        valueType="number"
        options={VISIBILITY_OPTIONS}
        value=""
        onValueChange={() => {}}
        placeholder="Select visibility..."
        aria-label="Visibility"
      />,
    );
    const trigger = screen.getByRole("combobox", { name: "Visibility" });
    expect(trigger.textContent).toContain("Select visibility...");
  });

  it("emits a number through onValueChange when an option is committed", () => {
    const onValueChange = vi.fn<(next: number) => void>();
    render(
      <Select
        valueType="number"
        options={VISIBILITY_OPTIONS}
        value={1}
        onValueChange={onValueChange}
        aria-label="Visibility"
      />,
    );
    const trigger = screen.getByRole("combobox", { name: "Visibility" });
    // Open + commit "Private" via keyboard so we don't depend on Popover
    // portal mount timing.
    fireEvent.keyDown(trigger, { key: "ArrowDown" });
    fireEvent.keyDown(trigger, { key: "End" });
    fireEvent.keyDown(trigger, { key: "Enter" });
    expect(onValueChange).toHaveBeenCalledTimes(1);
    const arg = onValueChange.mock.calls[0]?.[0];
    expect(typeof arg).toBe("number");
    expect(arg).toBe(3);
  });
});

describe("Select — renderItem prop", () => {
  it("uses option.label in the trigger but renderItem inside each listbox option", () => {
    render(
      <Select
        options={OPTIONS}
        value="volume_desc"
        onValueChange={() => {}}
        aria-label="Sort"
        renderItem={(opt) => (
          <span>
            {String(opt.label)} <em data-testid={`badge-${opt.value}`}>•</em>
          </span>
        )}
      />,
    );
    // Trigger keeps the plain label (no badge).
    const trigger = screen.getByRole("combobox", { name: "Sort" });
    expect(trigger.textContent).toContain("Sort: Volume ↓");
    expect(trigger.querySelector("[data-testid^=badge-]")).toBeNull();
    // Open the listbox and verify each rendered option carries the
    // renderItem badge.
    fireEvent.keyDown(trigger, { key: "ArrowDown" });
    expect(
      screen.getByTestId("badge-volume_desc").textContent,
    ).toBe("•");
    expect(
      screen.getByTestId("badge-alphabetical").textContent,
    ).toBe("•");
  });
});
