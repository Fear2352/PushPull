import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { renderHook } from "@testing-library/react";
import { useRef, type RefObject } from "react";
import { useScrollMargin } from "@/app/(app)/discover/useVirtualDiscoverGrid";

/**
 * Regression for Reaudit Features 01–09 / M2 — `useScrollMargin` must
 * NOT subscribe to `window.scroll`. The grid's absolute document offset
 * is stable during scroll, so a scroll subscription would force a layout
 * read (`getBoundingClientRect()`) on every tick with no information
 * gain. These tests lock the subscription surface to `resize` +
 * `ResizeObserver` only.
 */

class NoopResizeObserver {
  observe(): void {}
  unobserve(): void {}
  disconnect(): void {}
}

beforeEach(() => {
  globalThis.ResizeObserver =
    NoopResizeObserver as unknown as typeof ResizeObserver;
});

afterEach(() => {
  vi.restoreAllMocks();
});

function useScrollMarginWithRef() {
  const ref = useRef<HTMLDivElement | null>(null);
  const margin = useScrollMargin(ref as RefObject<HTMLElement | null>);
  return { ref, margin };
}

describe("useScrollMargin (Reaudit Features 01–09 / M2)", () => {
  it("subscribes to window.resize but NOT window.scroll", () => {
    const addSpy = vi.spyOn(window, "addEventListener");
    renderHook(() => useScrollMarginWithRef());

    const hookEvents = addSpy.mock.calls
      .map((call) => call[0])
      .filter(
        (ev): ev is "resize" | "scroll" =>
          ev === "resize" || ev === "scroll"
      );

    expect(hookEvents).toContain("resize");
    expect(hookEvents).not.toContain("scroll");
  });

  it("removes its resize listener on unmount and leaves no scroll listener to clean up", () => {
    const addSpy = vi.spyOn(window, "addEventListener");
    const removeSpy = vi.spyOn(window, "removeEventListener");
    const { unmount } = renderHook(() => useScrollMarginWithRef());

    const addedScrolls = addSpy.mock.calls.filter(
      (call) => call[0] === "scroll"
    ).length;
    expect(addedScrolls).toBe(0);

    unmount();

    const removedEvents = removeSpy.mock.calls.map((call) => call[0]);
    expect(removedEvents).toContain("resize");
    expect(removedEvents).not.toContain("scroll");
  });

  it("firing a window.scroll event does not invoke getBoundingClientRect", () => {
    // Count getBoundingClientRect calls on HTMLElement.prototype while the
    // hook is mounted. Before Reaudit M2 fix, the hook subscribed to
    // window.scroll and called rect on every notify. After the fix, rect
    // is read on initial snapshot + on resize/ResizeObserver ticks only —
    // scroll events should be inert.
    const originalRect = HTMLElement.prototype.getBoundingClientRect;
    let rectCalls = 0;
    HTMLElement.prototype.getBoundingClientRect = function (): DOMRect {
      rectCalls += 1;
      return {
        width: 0,
        height: 0,
        top: 0,
        left: 0,
        right: 0,
        bottom: 0,
        x: 0,
        y: 0,
        toJSON() {
          return {};
        },
      };
    };

    try {
      renderHook(() => useScrollMarginWithRef());
      const baseline = rectCalls;

      for (let i = 0; i < 20; i++) {
        window.dispatchEvent(new Event("scroll"));
      }

      expect(rectCalls).toBe(baseline);
    } finally {
      HTMLElement.prototype.getBoundingClientRect = originalRect;
    }
  });
});
