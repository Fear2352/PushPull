import { describe, it, expect, afterEach, vi } from "vitest";
import { render, screen, cleanup, fireEvent } from "@testing-library/react";
import { createRef } from "react";
import { Checkbox } from "@/components/ui/Checkbox";

afterEach(() => {
  cleanup();
});

describe("Checkbox primitive (MT-82)", () => {
  it("renders an unchecked native input with the custom visual sibling", () => {
    render(<Checkbox aria-label="Remember me" />);
    const input = screen.getByRole("checkbox", { name: "Remember me" });
    expect(input).toBeInTheDocument();
    expect(input).not.toBeChecked();
    // The sibling paint layer is present.
    expect(input.parentElement?.querySelector(".checkbox-visual")).not.toBeNull();
    // The native input is visually hidden (opacity 0) but kept in the DOM
    // for a11y + form submission.
    expect(input.className).toContain("checkbox-input");
  });

  it("reflects the `checked` prop on the underlying input", () => {
    const { rerender } = render(
      <Checkbox aria-label="Accept" checked={false} onChange={() => {}} />,
    );
    const input = screen.getByRole("checkbox", { name: "Accept" });
    expect(input).not.toBeChecked();
    rerender(
      <Checkbox aria-label="Accept" checked={true} onChange={() => {}} />,
    );
    expect(input).toBeChecked();
  });

  it("forwards `onChange` with the raw change event", () => {
    const handler = vi.fn();
    render(<Checkbox aria-label="Opt in" onChange={handler} />);
    const input = screen.getByRole("checkbox", { name: "Opt in" });
    fireEvent.click(input);
    expect(handler).toHaveBeenCalledTimes(1);
    expect(handler.mock.calls[0][0].target.checked).toBe(true);
  });

  it("forwards the `disabled` attribute to the native input", () => {
    render(<Checkbox aria-label="Disabled" disabled />);
    const input = screen.getByRole("checkbox", { name: "Disabled" });
    expect(input).toBeDisabled();
  });

  it("accepts a ref that points at the native <input>", () => {
    const ref = createRef<HTMLInputElement>();
    render(<Checkbox aria-label="Indeterm" ref={ref} />);
    expect(ref.current).not.toBeNull();
    expect(ref.current?.tagName).toBe("INPUT");
    // Consumers like ExerciseMuscleSelector flip the `indeterminate` flag
    // imperatively via the ref. The primitive must expose the raw input
    // for that pattern to keep working.
    if (ref.current) {
      ref.current.indeterminate = true;
      expect(ref.current.indeterminate).toBe(true);
    }
  });

  it("passes through arbitrary aria-* props", () => {
    render(
      <Checkbox
        aria-label="Terms"
        aria-invalid="true"
        aria-describedby="terms-error"
      />,
    );
    const input = screen.getByRole("checkbox", { name: "Terms" });
    expect(input.getAttribute("aria-invalid")).toBe("true");
    expect(input.getAttribute("aria-describedby")).toBe("terms-error");
  });
});
