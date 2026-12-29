"use client";

import { ChevronLeft, ChevronRight } from "lucide-react";

import { Select } from "@/components/ui/select";

/**
 * Paginated list navigation — Prev / "Page N of M" / Next + per-page
 * picker. Pure presentation: the consumer owns page/per_page state and
 * wires the callbacks into URL + local storage as it sees fit. Mount
 * twice (top and bottom of a long list) and the consumer gets a
 * mirrored pair — this primitive stays dumb about position.
 *
 * The per-page picker uses the canonical `<Select valueType="number">`
 * (Phase 57.4); it emits `onPerPageChange` with the new value. The
 * consumer is responsible for resetting `currentPage` to 1 — the
 * primitive does not do that itself because the reset decision usually
 * pairs with a localStorage write.
 */
export interface PaginationProps {
  currentPage: number;
  totalPages: number;
  perPage: number;
  perPageOptions?: readonly number[];
  onPageChange: (page: number) => void;
  onPerPageChange: (perPage: number) => void;
  disabled?: boolean;
  ariaLabel?: string;
}

const DEFAULT_PER_PAGE_OPTIONS: readonly number[] = [
  10, 20, 30, 40, 50, 60, 70, 80, 90, 100,
];

export function Pagination({
  currentPage,
  totalPages,
  perPage,
  perPageOptions = DEFAULT_PER_PAGE_OPTIONS,
  onPageChange,
  onPerPageChange,
  disabled = false,
  ariaLabel = "Pagination",
}: PaginationProps) {
  const clampedTotalPages = Math.max(totalPages, 1);
  const atFirst = currentPage <= 1;
  const atLast = currentPage >= clampedTotalPages;
  const prevDisabled = disabled || atFirst;
  const nextDisabled = disabled || atLast;

  return (
    <nav
      className="pagination"
      aria-label={ariaLabel}
      data-disabled={disabled ? "true" : undefined}
    >
      <button
        type="button"
        className="pagination-btn"
        onClick={() => onPageChange(currentPage - 1)}
        disabled={prevDisabled}
        aria-label="Previous page"
      >
        <ChevronLeft size={14} aria-hidden="true" />
        <span>Previous</span>
      </button>

      <span className="pagination-status" aria-live="polite">
        Page {currentPage} of {clampedTotalPages}
      </span>

      <button
        type="button"
        className="pagination-btn"
        onClick={() => onPageChange(currentPage + 1)}
        disabled={nextDisabled}
        aria-label="Next page"
      >
        <span>Next</span>
        <ChevronRight size={14} aria-hidden="true" />
      </button>

      <label className="pagination-per-page">
        <span className="pagination-per-page-label">Items per page</span>
        <Select
          className="pagination-per-page-select"
          valueType="number"
          options={perPageOptions.map((n) => ({
            value: String(n),
            label: String(n),
          }))}
          value={perPage}
          onValueChange={onPerPageChange}
          disabled={disabled}
          aria-label="Items per page"
        />
      </label>
    </nav>
  );
}

export { DEFAULT_PER_PAGE_OPTIONS };
