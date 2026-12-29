"use client";

import {
  useCallback,
  useMemo,
  useSyncExternalStore,
  type RefObject,
} from "react";
import { useWindowVirtualizer } from "@tanstack/react-virtual";

/**
 * Virtualization hook for the discover result grid.
 *
 * Feature 07 (post-Reaudit-1). Plan: `documentation/plans/future_features/07_virtualized_scroll.md`.
 *
 * Design notes:
 *
 * - **Window scrolling preserved.** Current discover UX scrolls the
 *   window, not a div. `useWindowVirtualizer` keeps that — any page
 *   chrome (top bar, sidebar) continues to behave exactly as before,
 *   satisfying the plan's "No perceptible UX change for users with
 *   <500 results" invariant.
 *
 * - **Column-aware row virtualization.** The discover grid is
 *   responsive (1 / 2 / 3 columns at <720 / <1200 / ≥1200px). Instead
 *   of collapsing the grid to one card per virtual row (which would
 *   be a visible regression on wide screens), this hook derives the
 *   column count from the container width and virtualizes *rows* of
 *   `columns` cards each. The plan's "Deferred" section explicitly
 *   sanctions this path ("consider `useVirtualizer` with manual
 *   column awareness").
 *
 * - **React 19 compliance.** The column count is sourced from a
 *   `useSyncExternalStore` subscription over `ResizeObserver`. No
 *   effect in this hook calls `setState` unconditionally — the
 *   external store pattern satisfies `react-hooks/set-state-in-effect`.
 *
 * - **Dynamic row heights.** `estimateSize` returns a sensible initial
 *   guess (~200px for single-card rows, grows with card count); the
 *   virtualizer re-measures rendered rows via `measureElement` after
 *   layout, so variable card heights (long descriptions, tag counts)
 *   don't cause visible jumps.
 *
 * - **Scroll margin.** `useWindowVirtualizer` needs to know how far
 *   the grid container is offset from the top of the document to
 *   translate window scroll into virtual-list offsets. The value
 *   only changes when the grid moves in the document (window resize,
 *   chrome collapse, content-above-the-grid reflow) — it is stable
 *   during scroll. `useScrollMargin` therefore subscribes to
 *   `window.resize` + a `ResizeObserver` on the container and
 *   `document.body`, but NOT to `window.scroll`. Subscribing to
 *   `scroll` would call `getBoundingClientRect()` ~60 Hz on every
 *   scroll tick — React dedupes via `Object.is`, so no re-render,
 *   but the forced layout read is still real cost on low-end
 *   devices. Reaudit Features 01–09 / M2.
 */

type Breakpoint = 1 | 2 | 3;

const COLUMN_SERVER_FALLBACK: Breakpoint = 1;

function columnsForWidth(width: number): Breakpoint {
  if (width >= 1200) return 3;
  if (width >= 720) return 2;
  return 1;
}

function useColumnCount(
  parentRef: RefObject<HTMLElement | null>
): Breakpoint {
  const subscribe = useCallback(
    (notify: () => void) => {
      const el = parentRef.current;
      if (el === null) return () => {};
      if (typeof ResizeObserver === "undefined") return () => {};
      const observer = new ResizeObserver(() => notify());
      observer.observe(el);
      return () => observer.disconnect();
    },
    [parentRef]
  );

  const getSnapshot = useCallback((): Breakpoint => {
    const el = parentRef.current;
    if (el === null) return COLUMN_SERVER_FALLBACK;
    return columnsForWidth(el.clientWidth);
  }, [parentRef]);

  const getServerSnapshot = useCallback(
    (): Breakpoint => COLUMN_SERVER_FALLBACK,
    []
  );

  return useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
}

/**
 * Subscribes the caller to document-offset changes of the grid container.
 *
 * Recomputes on `window.resize` + container / `document.body`
 * `ResizeObserver` ticks only — NOT on every `window.scroll` event.
 * The grid's absolute document offset is stable during scroll, so a
 * `scroll` subscription would force a layout read (`getBoundingClientRect`)
 * ~60 Hz with no information gain. Reaudit Features 01–09 / M2.
 */
export function useScrollMargin(
  parentRef: RefObject<HTMLElement | null>
): number {
  const subscribe = useCallback(
    (notify: () => void) => {
      if (typeof window === "undefined") return () => {};
      window.addEventListener("resize", notify, { passive: true });
      let ro: ResizeObserver | null = null;
      const el = parentRef.current;
      if (el !== null && typeof ResizeObserver !== "undefined") {
        ro = new ResizeObserver(() => notify());
        ro.observe(el);
        if (document.body !== null) ro.observe(document.body);
      }
      return () => {
        window.removeEventListener("resize", notify);
        if (ro !== null) ro.disconnect();
      };
    },
    [parentRef]
  );

  const getSnapshot = useCallback(() => {
    const el = parentRef.current;
    if (el === null || typeof window === "undefined") return 0;
    return el.getBoundingClientRect().top + window.scrollY;
  }, [parentRef]);

  const getServerSnapshot = useCallback(() => 0, []);

  return useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
}

export interface UseVirtualDiscoverGridArgs {
  count: number;
  parentRef: RefObject<HTMLElement | null>;
  estimateRowHeight?: number;
  overscan?: number;
  /** When set, overrides the responsive column count (e.g. 1 for rows). */
  forceColumns?: Breakpoint;
}

export function useVirtualDiscoverGrid({
  count,
  parentRef,
  estimateRowHeight = 120,
  overscan = 4,
  forceColumns,
}: UseVirtualDiscoverGridArgs) {
  const measured = useColumnCount(parentRef);
  const columns: Breakpoint = forceColumns ?? measured;
  const rowCount = count === 0 ? 0 : Math.ceil(count / columns);
  const scrollMargin = useScrollMargin(parentRef);

  const virtualizer = useWindowVirtualizer({
    count: rowCount,
    estimateSize: () => estimateRowHeight,
    overscan,
    scrollMargin,
  });

  const virtualRows = virtualizer.getVirtualItems();

  return useMemo(
    () => ({
      virtualizer,
      virtualRows,
      columns,
      rowCount,
      totalSize: virtualizer.getTotalSize(),
    }),
    [virtualizer, virtualRows, columns, rowCount]
  );
}
