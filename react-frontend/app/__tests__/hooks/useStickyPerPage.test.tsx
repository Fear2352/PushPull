import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { useStickyPerPage } from "@/lib/hooks/useStickyPerPage";

const KEY = "test.perPage";

beforeEach(() => {
  window.localStorage.clear();
});

afterEach(() => {
  window.localStorage.clear();
});

describe("useStickyPerPage", () => {
  it("returns the default when nothing is in URL or localStorage", () => {
    const { result } = renderHook(() => useStickyPerPage(KEY, 20, null));
    expect(result.current.value).toBe(20);
  });

  it("prefers the URL value when present, even when localStorage is set", () => {
    window.localStorage.setItem(KEY, "50");
    const { result } = renderHook(() => useStickyPerPage(KEY, 20, 70));
    expect(result.current.value).toBe(70);
  });

  it("falls back to localStorage when URL value is null", () => {
    window.localStorage.setItem(KEY, "50");
    const { result, rerender } = renderHook(() =>
      useStickyPerPage(KEY, 20, null),
    );
    // First render: no localStorage read yet (SSR-safe — runs in effect).
    // React 19 + jsdom schedules the effect synchronously post-commit.
    rerender();
    expect(result.current.value).toBe(50);
  });

  it("falls back to default when localStorage is empty and URL is null", () => {
    const { result } = renderHook(() => useStickyPerPage(KEY, 30, null));
    expect(result.current.value).toBe(30);
  });

  it("ignores non-numeric / non-positive localStorage entries", () => {
    window.localStorage.setItem(KEY, "garbage");
    const { result } = renderHook(() => useStickyPerPage(KEY, 20, null));
    expect(result.current.value).toBe(20);
  });

  it("writes to localStorage on setStickyValue", () => {
    const { result } = renderHook(() => useStickyPerPage(KEY, 20, null));
    act(() => result.current.setStickyValue(40));
    expect(window.localStorage.getItem(KEY)).toBe("40");
    expect(result.current.value).toBe(40);
  });

  it("does NOT write to localStorage when only urlValue changes", () => {
    const { rerender } = renderHook(
      ({ u }: { u: number | null }) => useStickyPerPage(KEY, 20, u),
      { initialProps: { u: null as number | null } },
    );
    expect(window.localStorage.getItem(KEY)).toBeNull();
    rerender({ u: 60 });
    expect(window.localStorage.getItem(KEY)).toBeNull();
  });

  it("URL takes precedence over sticky even after explicit set", () => {
    const { result, rerender } = renderHook(
      ({ u }: { u: number | null }) => useStickyPerPage(KEY, 20, u),
      { initialProps: { u: null as number | null } },
    );
    act(() => result.current.setStickyValue(40));
    expect(result.current.value).toBe(40);
    rerender({ u: 15 });
    expect(result.current.value).toBe(15);
  });
});
