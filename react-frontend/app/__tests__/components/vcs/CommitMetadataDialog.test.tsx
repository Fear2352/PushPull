import { describe, it, expect, vi, afterEach } from "vitest";
import {
  render,
  screen,
  cleanup,
  fireEvent,
  waitFor,
} from "@testing-library/react";
import { CommitMetadataDialog } from "@/components/vcs/CommitMetadataDialog";

describe("CommitMetadataDialog", () => {
  afterEach(() => {
    cleanup();
    document.body.style.overflow = "";
  });

  it("does not render when closed", () => {
    const { container } = render(
      <CommitMetadataDialog
        isOpen={false}
        title="Initial commit"
        submitLabel="Create"
        defaultName=""
        defaultMessage=""
        onConfirm={() => {}}
        onCancel={() => {}}
      />
    );
    expect(container.firstChild).toBeNull();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("renders with prefilled defaults when opened", async () => {
    render(
      <CommitMetadataDialog
        isOpen={true}
        title="Initial commit"
        submitLabel="Create bundle"
        defaultName="Initial commit"
        defaultMessage="First version of MyBundle."
        onConfirm={() => {}}
        onCancel={() => {}}
      />
    );
    const dialog = await screen.findByRole("dialog", { name: /initial commit/i });
    expect(dialog).toBeInTheDocument();
    expect(screen.getByLabelText(/name/i)).toHaveValue("Initial commit");
    expect(screen.getByLabelText(/message/i)).toHaveValue(
      "First version of MyBundle."
    );
    expect(
      screen.getByRole("button", { name: /create bundle/i })
    ).toBeInTheDocument();
  });

  it("fires onConfirm with current name and message on submit", async () => {
    const onConfirm = vi.fn();
    render(
      <CommitMetadataDialog
        isOpen={true}
        title="Initial commit"
        submitLabel="Create"
        defaultName="Initial commit"
        defaultMessage="Default msg."
        onConfirm={onConfirm}
        onCancel={() => {}}
      />
    );
    fireEvent.change(screen.getByLabelText(/name/i), {
      target: { value: "Custom name" },
    });
    fireEvent.change(screen.getByLabelText(/message/i), {
      target: { value: "Custom msg." },
    });
    fireEvent.click(screen.getByRole("button", { name: /create/i }));
    await waitFor(() => {
      expect(onConfirm).toHaveBeenCalledWith("Custom name", "Custom msg.");
    });
  });

  it("fires onCancel when the Cancel button is clicked", () => {
    const onCancel = vi.fn();
    render(
      <CommitMetadataDialog
        isOpen={true}
        title="Initial commit"
        submitLabel="Create"
        defaultName="Initial commit"
        defaultMessage="Msg."
        onCancel={onCancel}
        onConfirm={() => {}}
      />
    );
    fireEvent.click(screen.getByRole("button", { name: /cancel/i }));
    expect(onCancel).toHaveBeenCalled();
  });

  it("disables submit while isSubmitting is true and flips label", () => {
    render(
      <CommitMetadataDialog
        isOpen={true}
        title="Initial commit"
        submitLabel="Create"
        submittingLabel="Creating..."
        defaultName="Initial commit"
        defaultMessage="Msg."
        isSubmitting={true}
        onConfirm={() => {}}
        onCancel={() => {}}
      />
    );
    const submit = screen.getByRole("button", { name: /creating/i });
    expect(submit).toBeDisabled();
    expect(submit).toHaveTextContent("Creating...");
  });

  it("renders commit_name field error below the name input", () => {
    render(
      <CommitMetadataDialog
        isOpen={true}
        title="Initial commit"
        submitLabel="Create"
        defaultName="Initial commit"
        defaultMessage="Msg."
        fieldErrors={{ commit_name: ["Name is already taken."] }}
        onConfirm={() => {}}
        onCancel={() => {}}
      />
    );
    expect(screen.getByText(/name is already taken/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/name/i)).toHaveAttribute(
      "aria-invalid",
      "true"
    );
  });

  it("Escape triggers onCancel when not submitting", () => {
    const onCancel = vi.fn();
    render(
      <CommitMetadataDialog
        isOpen={true}
        title="Initial commit"
        submitLabel="Create"
        defaultName="Initial commit"
        defaultMessage="Msg."
        onConfirm={() => {}}
        onCancel={onCancel}
      />
    );
    fireEvent.keyDown(document, { key: "Escape" });
    expect(onCancel).toHaveBeenCalled();
  });

  it("disables submit when name is empty after trimming", () => {
    render(
      <CommitMetadataDialog
        isOpen={true}
        title="Initial commit"
        submitLabel="Create"
        defaultName="   "
        defaultMessage="Msg."
        onConfirm={() => {}}
        onCancel={() => {}}
      />
    );
    const submit = screen.getByRole("button", { name: /create/i });
    expect(submit).toBeDisabled();
  });
});
