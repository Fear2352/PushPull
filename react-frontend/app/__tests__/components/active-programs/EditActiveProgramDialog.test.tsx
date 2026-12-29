import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, cleanup, fireEvent } from "@testing-library/react";
import { EditActiveProgramDialog } from "@/components/active-programs/EditActiveProgramDialog";
import type { UserActiveProgram } from "@/lib/types";

function ap(overrides: Partial<UserActiveProgram> = {}): UserActiveProgram {
  return {
    id: 1,
    user_id: 1,
    program_commit_id: 10,
    start_date: "2026-04-01",
    end_date: null,
    repeat_forever: false,
    current_day_index: 0,
    total_days: 7,
    is_complete: false,
    program_commit: {
      id: 10,
      name: "Initial commit",
      hash: "abcdef1234567890",
      program_id: 100,
      program_name: "Push Pull Legs",
    },
    created_at: "2026-04-01T00:00:00Z",
    updated_at: "2026-04-01T00:00:00Z",
    ...overrides,
  };
}

describe("EditActiveProgramDialog", () => {
  afterEach(() => {
    cleanup();
    document.body.style.overflow = "";
  });

  it("does not render when closed", () => {
    render(
      <EditActiveProgramDialog
        isOpen={false}
        activeProgram={ap()}
        onConfirm={() => {}}
        onCancel={() => {}}
      />
    );
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("does not render when activeProgram is null", () => {
    render(
      <EditActiveProgramDialog
        isOpen={true}
        activeProgram={null}
        onConfirm={() => {}}
        onCancel={() => {}}
      />
    );
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("hydrates from the active program fields on open", () => {
    render(
      <EditActiveProgramDialog
        isOpen={true}
        activeProgram={ap({ end_date: "2026-05-01", repeat_forever: false })}
        onConfirm={() => {}}
        onCancel={() => {}}
      />
    );
    const endInput = screen.getByLabelText(/End date/i) as HTMLInputElement;
    expect(endInput.value).toBe("2026-05-01");
    expect((screen.getByLabelText(/Repeat forever/i) as HTMLInputElement).checked).toBe(
      false
    );
  });

  it("submits the edited payload", () => {
    const onConfirm = vi.fn();
    render(
      <EditActiveProgramDialog
        isOpen={true}
        activeProgram={ap()}
        onConfirm={onConfirm}
        onCancel={() => {}}
      />
    );
    const endInput = screen.getByLabelText(/End date/i);
    fireEvent.change(endInput, { target: { value: "2026-06-01" } });
    fireEvent.click(screen.getByRole("button", { name: /Save/i }));
    expect(onConfirm).toHaveBeenCalledWith({
      end_date: "2026-06-01",
      repeat_forever: false,
    });
  });

  it("sends end_date: null when the field is cleared", () => {
    const onConfirm = vi.fn();
    render(
      <EditActiveProgramDialog
        isOpen={true}
        activeProgram={ap({ end_date: "2026-05-01" })}
        onConfirm={onConfirm}
        onCancel={() => {}}
      />
    );
    fireEvent.change(screen.getByLabelText(/End date/i), {
      target: { value: "" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Save/i }));
    expect(onConfirm).toHaveBeenCalledWith({
      end_date: null,
      repeat_forever: false,
    });
  });

  it("disables end_date when repeat_forever is checked and clears its value", () => {
    const onConfirm = vi.fn();
    render(
      <EditActiveProgramDialog
        isOpen={true}
        activeProgram={ap({ end_date: "2026-05-01" })}
        onConfirm={onConfirm}
        onCancel={() => {}}
      />
    );
    const endInput = screen.getByLabelText(/End date/i) as HTMLInputElement;
    fireEvent.click(screen.getByLabelText(/Repeat forever/i));
    expect(endInput.disabled).toBe(true);
    expect(endInput.value).toBe("");
    fireEvent.click(screen.getByRole("button", { name: /Save/i }));
    expect(onConfirm).toHaveBeenCalledWith({
      end_date: null,
      repeat_forever: true,
    });
  });

  it("renders inline 422 field errors", () => {
    render(
      <EditActiveProgramDialog
        isOpen={true}
        activeProgram={ap()}
        fieldErrors={{
          end_date: ["The end date must be on or after the start date."],
        }}
        onConfirm={() => {}}
        onCancel={() => {}}
      />
    );
    expect(
      screen.getByText(/must be on or after the start date/i)
    ).toBeInTheDocument();
  });

  it("blocks Escape-to-close while submitting", () => {
    const onCancel = vi.fn();
    const { rerender } = render(
      <EditActiveProgramDialog
        isOpen={true}
        activeProgram={ap()}
        isSubmitting={false}
        onConfirm={() => {}}
        onCancel={onCancel}
      />
    );
    fireEvent.keyDown(document, { key: "Escape" });
    expect(onCancel).toHaveBeenCalledTimes(1);

    rerender(
      <EditActiveProgramDialog
        isOpen={true}
        activeProgram={ap()}
        isSubmitting={true}
        onConfirm={() => {}}
        onCancel={onCancel}
      />
    );
    fireEvent.keyDown(document, { key: "Escape" });
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  // ── Phase 69 / MT-188 — bounded cycling preview (parity with activate dialog) ──
  // The edit dialog reads `total_days` from the active program record
  // directly. Same conditional rules: hidden by default, shown when
  // end_date past natural, hidden when inside natural window or when
  // repeat_forever is on. Plus: the End-date input must NOT have a
  // `max` attribute (engine cycles, no clamp).

  it("shows the cycle-count preview when end_date exceeds start + total_days - 1", () => {
    render(
      <EditActiveProgramDialog
        isOpen={true}
        activeProgram={ap({
          start_date: "2026-04-28",
          total_days: 3,
          end_date: "2026-05-12",
        })}
        onConfirm={() => {}}
        onCancel={() => {}}
      />
    );
    // 3-day program, 15-day window → ⌈15 / 3⌉ = 5 cycles.
    const hint = screen.getByTestId("end-date-cycle-preview");
    expect(hint).toHaveTextContent("Program runs 3 days");
    expect(hint).toHaveTextContent("will cycle 5 times");
    expect(hint).toHaveTextContent("through 2026-05-12");
  });

  it("does not render `max` on the End-date input (engine cycles, no clamp)", () => {
    render(
      <EditActiveProgramDialog
        isOpen={true}
        activeProgram={ap({
          start_date: "2026-04-28",
          total_days: 3,
          end_date: "2026-05-12",
        })}
        onConfirm={() => {}}
        onCancel={() => {}}
      />
    );
    expect(screen.getByLabelText(/End date/i)).not.toHaveAttribute("max");
  });

  it("hides the preview when end_date is empty", () => {
    render(
      <EditActiveProgramDialog
        isOpen={true}
        activeProgram={ap({
          start_date: "2026-04-28",
          total_days: 3,
          end_date: null,
        })}
        onConfirm={() => {}}
        onCancel={() => {}}
      />
    );
    expect(
      screen.queryByTestId("end-date-cycle-preview"),
    ).not.toBeInTheDocument();
  });

  it("hides the preview when end_date is inside the natural window", () => {
    render(
      <EditActiveProgramDialog
        isOpen={true}
        activeProgram={ap({
          start_date: "2026-04-28",
          total_days: 7,
          end_date: "2026-05-03",
        })}
        onConfirm={() => {}}
        onCancel={() => {}}
      />
    );
    expect(
      screen.queryByTestId("end-date-cycle-preview"),
    ).not.toBeInTheDocument();
  });

  it("hides the preview when 'Repeat forever' is enabled", () => {
    render(
      <EditActiveProgramDialog
        isOpen={true}
        activeProgram={ap({
          start_date: "2026-04-28",
          total_days: 3,
          end_date: "2026-05-12",
          repeat_forever: true,
        })}
        onConfirm={() => {}}
        onCancel={() => {}}
      />
    );
    expect(
      screen.queryByTestId("end-date-cycle-preview"),
    ).not.toBeInTheDocument();
  });
});
