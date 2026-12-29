import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

import {
  DEFAULT_PER_PAGE_OPTIONS,
  Pagination,
} from "@/components/library/Pagination";

afterEach(() => cleanup());

describe("<Pagination>", () => {
  function renderPagination(overrides: Partial<{
    currentPage: number;
    totalPages: number;
    perPage: number;
    perPageOptions: readonly number[];
    disabled: boolean;
  }> = {}) {
    const onPageChange = vi.fn();
    const onPerPageChange = vi.fn();
    render(
      <Pagination
        currentPage={overrides.currentPage ?? 1}
        totalPages={overrides.totalPages ?? 5}
        perPage={overrides.perPage ?? 20}
        perPageOptions={overrides.perPageOptions}
        onPageChange={onPageChange}
        onPerPageChange={onPerPageChange}
        disabled={overrides.disabled}
      />,
    );
    return { onPageChange, onPerPageChange };
  }

  it("renders Prev, status, Next, and per-page picker", () => {
    renderPagination({ currentPage: 2, totalPages: 7, perPage: 30 });

    expect(screen.getByRole("button", { name: "Previous page" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Next page" })).toBeTruthy();
    expect(screen.getByText("Page 2 of 7")).toBeTruthy();
    // The per-page picker is the canonical `<Select>` (Phase 57.4) —
    // a `role="combobox"` trigger, not a native `<select>`. The current
    // `perPage` value renders inside the trigger as the option label.
    const trigger = screen.getByRole("combobox", { name: "Items per page" });
    expect(trigger.textContent).toContain("30");
  });

  it("defaults the per-page options to [10, 20, … 100] step 10", () => {
    renderPagination();
    fireEvent.click(
      screen.getByRole("combobox", { name: "Items per page" }),
    );
    const optionValues = screen
      .getAllByRole("option")
      .map((el) => el.textContent ?? "");
    expect(optionValues).toEqual(
      DEFAULT_PER_PAGE_OPTIONS.map((n) => String(n)),
    );
  });

  it("accepts a custom `perPageOptions` prop", () => {
    renderPagination({ perPageOptions: [5, 15, 50] });
    fireEvent.click(
      screen.getByRole("combobox", { name: "Items per page" }),
    );
    const optionValues = screen
      .getAllByRole("option")
      .map((el) => el.textContent ?? "");
    expect(optionValues).toEqual(["5", "15", "50"]);
  });

  it("disables Prev on page 1", () => {
    renderPagination({ currentPage: 1, totalPages: 3 });
    expect(
      (screen.getByRole("button", { name: "Previous page" }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);
    expect(
      (screen.getByRole("button", { name: "Next page" }) as HTMLButtonElement)
        .disabled,
    ).toBe(false);
  });

  it("disables Next on the last page", () => {
    renderPagination({ currentPage: 3, totalPages: 3 });
    expect(
      (screen.getByRole("button", { name: "Previous page" }) as HTMLButtonElement)
        .disabled,
    ).toBe(false);
    expect(
      (screen.getByRole("button", { name: "Next page" }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);
  });

  it("disables everything when `disabled` is true", () => {
    renderPagination({ currentPage: 2, totalPages: 5, disabled: true });
    expect(
      (screen.getByRole("button", { name: "Previous page" }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);
    expect(
      (screen.getByRole("button", { name: "Next page" }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);
    expect(
      (
        screen.getByRole("combobox", {
          name: "Items per page",
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(true);
  });

  it("fires onPageChange with currentPage-1 on Prev click", () => {
    const { onPageChange } = renderPagination({
      currentPage: 4,
      totalPages: 5,
    });
    fireEvent.click(screen.getByRole("button", { name: "Previous page" }));
    expect(onPageChange).toHaveBeenCalledWith(3);
  });

  it("fires onPageChange with currentPage+1 on Next click", () => {
    const { onPageChange } = renderPagination({
      currentPage: 4,
      totalPages: 5,
    });
    fireEvent.click(screen.getByRole("button", { name: "Next page" }));
    expect(onPageChange).toHaveBeenCalledWith(5);
  });

  it("fires onPerPageChange with the new numeric value", () => {
    const { onPerPageChange } = renderPagination({ perPage: 20 });
    fireEvent.click(
      screen.getByRole("combobox", { name: "Items per page" }),
    );
    fireEvent.click(screen.getByRole("option", { name: "50" }));
    expect(onPerPageChange).toHaveBeenCalledWith(50);
    expect(typeof onPerPageChange.mock.calls[0]?.[0]).toBe("number");
  });

  it("clamps `totalPages < 1` to 1 so the status label never reads 'Page 1 of 0'", () => {
    renderPagination({ currentPage: 1, totalPages: 0 });
    expect(screen.getByText("Page 1 of 1")).toBeTruthy();
  });
});
