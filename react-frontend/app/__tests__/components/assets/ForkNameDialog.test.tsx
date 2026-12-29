import { describe, it, expect, vi, afterEach } from "vitest";
import {
  render,
  screen,
  cleanup,
  fireEvent,
  waitFor,
} from "@testing-library/react";
import { ForkNameDialog } from "@/components/assets/ForkNameDialog";

const baseProps = {
  originName: "Push Up",
  originKind: "exercises" as const,
  onConfirm: () => {},
  onCancel: () => {},
};

describe("ForkNameDialog", () => {
  afterEach(() => {
    cleanup();
    // Make sure the body scroll lock from one test doesn't leak into
    // the next test — the component restores it on unmount but cleanup
    // happens after teardown.
    document.body.style.overflow = "";
  });

  it("does not render when closed", () => {
    const { container } = render(
      <ForkNameDialog {...baseProps} isOpen={false} />
    );
    expect(container.firstChild).toBeNull();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("renders with the origin name pre-filled when opened", async () => {
    render(<ForkNameDialog {...baseProps} isOpen={true} />);
    const dialog = await screen.findByRole("dialog", {
      name: /fork this exercise/i,
    });
    expect(dialog).toBeInTheDocument();
    expect(screen.getByLabelText(/name/i)).toHaveValue("Push Up");
  });

  it("varies the title by originKind", () => {
    const { rerender } = render(
      <ForkNameDialog
        {...baseProps}
        originKind="bundles"
        originName="PPL"
        isOpen={true}
      />
    );
    expect(
      screen.getByRole("dialog", { name: /fork this bundle/i })
    ).toBeInTheDocument();

    rerender(
      <ForkNameDialog
        {...baseProps}
        originKind="workouts"
        originName="Monday Push"
        isOpen={true}
      />
    );
    expect(
      screen.getByRole("dialog", { name: /fork this workout/i })
    ).toBeInTheDocument();

    rerender(
      <ForkNameDialog
        {...baseProps}
        originKind="programs"
        originName="PPL 6 Day"
        isOpen={true}
      />
    );
    expect(
      screen.getByRole("dialog", { name: /fork this program/i })
    ).toBeInTheDocument();
  });

  it("calls onConfirm with the trimmed new name on submit", async () => {
    const onConfirm = vi.fn();
    render(
      <ForkNameDialog {...baseProps} isOpen={true} onConfirm={onConfirm} />
    );
    fireEvent.change(screen.getByLabelText(/name/i), {
      target: { value: "  My Push Up  " },
    });
    fireEvent.click(screen.getByRole("button", { name: /^fork$/i }));
    await waitFor(() => {
      expect(onConfirm).toHaveBeenCalledWith("My Push Up");
    });
  });

  it("does not call onConfirm when the name is blank after trimming", () => {
    const onConfirm = vi.fn();
    render(
      <ForkNameDialog {...baseProps} isOpen={true} onConfirm={onConfirm} />
    );
    fireEvent.change(screen.getByLabelText(/name/i), {
      target: { value: "   " },
    });
    const submit = screen.getByRole("button", { name: /^fork$/i });
    expect(submit).toBeDisabled();
    fireEvent.click(submit);
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it("calls onCancel when the Cancel button is clicked", () => {
    const onCancel = vi.fn();
    render(
      <ForkNameDialog {...baseProps} isOpen={true} onCancel={onCancel} />
    );
    fireEvent.click(screen.getByRole("button", { name: /cancel/i }));
    expect(onCancel).toHaveBeenCalled();
  });

  it("calls onCancel when Escape is pressed and not submitting", () => {
    const onCancel = vi.fn();
    render(
      <ForkNameDialog {...baseProps} isOpen={true} onCancel={onCancel} />
    );
    fireEvent.keyDown(document, { key: "Escape" });
    expect(onCancel).toHaveBeenCalled();
  });

  it("does not call onCancel on Escape while submitting", () => {
    const onCancel = vi.fn();
    render(
      <ForkNameDialog
        {...baseProps}
        isOpen={true}
        isSubmitting={true}
        onCancel={onCancel}
      />
    );
    fireEvent.keyDown(document, { key: "Escape" });
    expect(onCancel).not.toHaveBeenCalled();
  });

  it("calls onCancel when the backdrop is clicked and not submitting", () => {
    const onCancel = vi.fn();
    const { container } = render(
      <ForkNameDialog {...baseProps} isOpen={true} onCancel={onCancel} />
    );
    // The backdrop is portalled into document.body, not the container.
    const backdrop = document.querySelector(
      ".dialog-backdrop"
    ) as HTMLElement;
    expect(backdrop).not.toBeNull();
    fireEvent.click(backdrop);
    expect(onCancel).toHaveBeenCalled();
    // Silence unused-variable lint without affecting the assertion.
    void container;
  });

  it("does not call onCancel on backdrop click while submitting", () => {
    const onCancel = vi.fn();
    render(
      <ForkNameDialog
        {...baseProps}
        isOpen={true}
        isSubmitting={true}
        onCancel={onCancel}
      />
    );
    const backdrop = document.querySelector(
      ".dialog-backdrop"
    ) as HTMLElement;
    fireEvent.click(backdrop);
    expect(onCancel).not.toHaveBeenCalled();
  });

  it("renders the fieldError below the input and marks it invalid", () => {
    render(
      <ForkNameDialog
        {...baseProps}
        isOpen={true}
        fieldError="You already have an exercise named 'Push Up'."
      />
    );
    expect(
      screen.getByText(/you already have an exercise/i)
    ).toBeInTheDocument();
    expect(screen.getByLabelText(/name/i)).toHaveAttribute(
      "aria-invalid",
      "true"
    );
  });

  it("disables inputs and flips the submit label while submitting", () => {
    render(
      <ForkNameDialog {...baseProps} isOpen={true} isSubmitting={true} />
    );
    const submit = screen.getByRole("button", { name: /forking/i });
    expect(submit).toBeDisabled();
    expect(submit).toHaveTextContent("Forking...");
    expect(screen.getByRole("button", { name: /cancel/i })).toBeDisabled();
    expect(screen.getByLabelText(/name/i)).toBeDisabled();
  });

  it("re-initialises the input value when re-opened with a different origin name", () => {
    const { rerender } = render(
      <ForkNameDialog {...baseProps} isOpen={true} originName="Push Up" />
    );
    // User types a custom name, then cancels.
    fireEvent.change(screen.getByLabelText(/name/i), {
      target: { value: "Custom" },
    });
    rerender(
      <ForkNameDialog {...baseProps} isOpen={false} originName="Push Up" />
    );
    // Caller re-opens with a different origin.
    rerender(
      <ForkNameDialog {...baseProps} isOpen={true} originName="Pull Up" />
    );
    // The re-open should re-initialise the controlled state with the new
    // default, not keep the previous custom input.
    expect(screen.getByLabelText(/name/i)).toHaveValue("Pull Up");
  });

  it("locks body scroll while open and restores on unmount", () => {
    document.body.style.overflow = "";
    const { unmount } = render(
      <ForkNameDialog {...baseProps} isOpen={true} />
    );
    expect(document.body.style.overflow).toBe("hidden");
    unmount();
    expect(document.body.style.overflow).toBe("");
  });
});
