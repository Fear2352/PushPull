import { describe, it, expect, vi, afterEach } from "vitest";
import {
  render,
  screen,
  cleanup,
  fireEvent,
  waitFor,
} from "@testing-library/react";
import { BlockTypePicker } from "@/components/workouts/BlockTypePicker";
import type { BlockType } from "@/lib/types";

const types: BlockType[] = [
  { id: 1, name: "straight_set", is_default: false },
  { id: 2, name: "Superset", is_default: false },
  { id: 3, name: "Circuit", is_default: false },
  { id: 5, name: "Block", is_default: true },
  { id: 13, name: "Mechanical drop set", is_default: false },
];

afterEach(() => cleanup());

describe("BlockTypePicker", () => {
  it("renders a chip with the current type name humanised", () => {
    render(
      <BlockTypePicker
        value={1}
        blockTypes={types}
        disabled={false}
        onChange={() => {}}
        ariaLabel="Block 1 type"
      />
    );
    const chip = screen.getByRole("button", { name: /block 1 type/i });
    expect(chip).toHaveTextContent(/straight set/i);
  });

  it("renders the chip as disabled when the disabled prop is set", () => {
    render(
      <BlockTypePicker
        value={1}
        blockTypes={types}
        disabled={true}
        onChange={() => {}}
        ariaLabel="Block 1 type"
      />
    );
    const chip = screen.getByRole("button", { name: /block 1 type/i });
    expect(chip).toBeDisabled();
  });

  it("opens the popover on chip click and lists all block type options", async () => {
    render(
      <BlockTypePicker
        value={1}
        blockTypes={types}
        disabled={false}
        onChange={() => {}}
        ariaLabel="Block 1 type"
      />
    );
    const chip = screen.getByRole("button", { name: /block 1 type/i });
    fireEvent.pointerDown(chip, { button: 0 });
    fireEvent.pointerUp(chip, { button: 0 });
    fireEvent.click(chip);
    await waitFor(() => {
      expect(
        screen.getByRole("option", { name: /^superset$/i })
      ).toBeInTheDocument();
    });
    expect(
      screen.getByRole("option", { name: /^circuit$/i })
    ).toBeInTheDocument();
    expect(screen.getByRole("option", { name: /^block$/i })).toBeInTheDocument();
    expect(
      screen.getByRole("option", { name: /mechanical drop set/i })
    ).toBeInTheDocument();
  });

  it("marks the currently-selected option with aria-selected=true", async () => {
    render(
      <BlockTypePicker
        value={5}
        blockTypes={types}
        disabled={false}
        onChange={() => {}}
        ariaLabel="Block 1 type"
      />
    );
    const chip = screen.getByRole("button", { name: /block 1 type/i });
    fireEvent.pointerDown(chip, { button: 0 });
    fireEvent.pointerUp(chip, { button: 0 });
    fireEvent.click(chip);
    const selected = await screen.findByRole("option", {
      name: /^block$/i,
    });
    expect(selected).toHaveAttribute("aria-selected", "true");
    const other = screen.getByRole("option", { name: /^superset$/i });
    expect(other).toHaveAttribute("aria-selected", "false");
  });

  it("invokes onChange with the selected block type id and closes the popover", async () => {
    const onChange = vi.fn();
    render(
      <BlockTypePicker
        value={1}
        blockTypes={types}
        disabled={false}
        onChange={onChange}
        ariaLabel="Block 1 type"
      />
    );
    const chip = screen.getByRole("button", { name: /block 1 type/i });
    fireEvent.pointerDown(chip, { button: 0 });
    fireEvent.pointerUp(chip, { button: 0 });
    fireEvent.click(chip);
    const option = await screen.findByRole("option", {
      name: /^superset$/i,
    });
    fireEvent.click(option);
    expect(onChange).toHaveBeenCalledWith(2);
    await waitFor(() => {
      expect(
        screen.queryByRole("option", { name: /^superset$/i })
      ).toBeNull();
    });
  });

  it("ArrowDown moves focus to the next option in the list", async () => {
    render(
      <BlockTypePicker
        value={1}
        blockTypes={types}
        disabled={false}
        onChange={() => {}}
        ariaLabel="Block 1 type"
      />
    );
    const chip = screen.getByRole("button", { name: /block 1 type/i });
    fireEvent.pointerDown(chip, { button: 0 });
    fireEvent.pointerUp(chip, { button: 0 });
    fireEvent.click(chip);
    const firstOption = await screen.findByRole("option", {
      name: /straight set/i,
    });
    // Auto-focus on open should put focus on the current selection.
    await waitFor(() => {
      expect(document.activeElement).toBe(firstOption);
    });
    fireEvent.keyDown(firstOption, { key: "ArrowDown" });
    const second = screen.getByRole("option", { name: /^superset$/i });
    expect(document.activeElement).toBe(second);
  });

  it("ArrowUp wraps to the last option when invoked on the first", async () => {
    render(
      <BlockTypePicker
        value={1}
        blockTypes={types}
        disabled={false}
        onChange={() => {}}
        ariaLabel="Block 1 type"
      />
    );
    const chip = screen.getByRole("button", { name: /block 1 type/i });
    fireEvent.pointerDown(chip, { button: 0 });
    fireEvent.pointerUp(chip, { button: 0 });
    fireEvent.click(chip);
    const firstOption = await screen.findByRole("option", {
      name: /straight set/i,
    });
    await waitFor(() => {
      expect(document.activeElement).toBe(firstOption);
    });
    fireEvent.keyDown(firstOption, { key: "ArrowUp" });
    const last = screen.getByRole("option", { name: /mechanical drop set/i });
    expect(document.activeElement).toBe(last);
  });
});
