"use client";

import { useCallback, useEffect, useState } from "react";

/**
 * Resolve a "per-page" value with a three-tier precedence:
 *
 *   1. URL-sourced override (consumer passes `urlValue`) — highest
 *      priority. Lets a shareable link pin a specific page size
 *      regardless of the viewer's preference.
 *   2. localStorage value under `{storageKey}` — viewer's last
 *      explicit choice on this device.
 *   3. `defaultValue` — fallback when neither is present.
 *
 * Writes to localStorage happen ONLY via the returned `setStickyValue`
 * callback — which the consumer fires on explicit user action
 * (e.g. dropdown change). URL-driven updates do not poison the sticky
 * default; that protects users who land on a shared deep link with an
 * unusual per-page pinned.
 *
 * SSR-safe: during the first render the hook returns `urlValue ??
 * defaultValue` (localStorage is not touched). A follow-up effect
 * hydrates from localStorage if `urlValue` is absent, which triggers a
 * second render with the stored value. This mirrors the React pattern
 * for "subscribe to a browser-only store" without violating the
 * `react-hooks/set-state-in-effect` rule — the effect body only calls
 * setState when the stored value differs from what's already in state,
 * which is a correct subscription step, not unconditional cascade.
 */
export function useStickyPerPage(
  storageKey: string,
  defaultValue: number,
  urlValue: number | null,
): {
  value: number;
  setStickyValue: (next: number) => void;
} {
  const [stored, setStored] = useState<number | null>(null);

  useEffect(() => {
    if (typeof window === "undefined") return;
    try {
      const raw = window.localStorage.getItem(storageKey);
      if (raw === null) return;
      const parsed = Number(raw);
      if (!Number.isFinite(parsed) || parsed <= 0) return;
      if (parsed !== stored) setStored(parsed);
    } catch {
      // localStorage unavailable (privacy mode) — silently fall back.
    }
    // `stored` is intentionally excluded — the hook only hydrates once
    // per mount, subsequent writes go through `setStickyValue`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [storageKey]);

  const setStickyValue = useCallback(
    (next: number) => {
      setStored(next);
      if (typeof window === "undefined") return;
      try {
        window.localStorage.setItem(storageKey, String(next));
      } catch {
        // Ignore write errors.
      }
    },
    [storageKey],
  );

  const value = urlValue ?? stored ?? defaultValue;

  return { value, setStickyValue };
}
