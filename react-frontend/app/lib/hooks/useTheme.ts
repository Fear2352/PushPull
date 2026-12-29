"use client";

import { useCallback, useSyncExternalStore } from "react";

/**
 * Theme management hook.
 *
 * The theme is applied via a `data-theme` attribute on `<html>` so the
 * design-token CSS variables in `globals.css` switch atomically. The
 * persisted preference lives in `localStorage` under the `theme` key
 * (`"light"` | `"dark"`).
 *
 * To prevent a flash of the wrong theme on first paint, the layout includes
 * an inline `<script>` that reads the same `localStorage` key BEFORE React
 * hydrates and sets `data-theme` directly on `<html>`. This hook reads from
 * the same DOM attribute via `useSyncExternalStore`, which keeps SSR + CSR
 * consistent and avoids the React-19 `set-state-in-effect` warning.
 */

export const THEME_STORAGE_KEY = "theme";
export type Theme = "light" | "dark";

const STORAGE_EVENT = "theme:changed";

function readDomTheme(): Theme {
  if (typeof document === "undefined") return "dark";
  const attr = document.documentElement.getAttribute("data-theme");
  return attr === "light" ? "light" : "dark";
}

function subscribe(callback: () => void): () => void {
  if (typeof window === "undefined") return () => {};
  // Listen to both same-tab updates (custom event) and cross-tab updates
  // (browser `storage` event fires in OTHER tabs when localStorage changes).
  const onStorage = (event: StorageEvent) => {
    if (event.key === THEME_STORAGE_KEY) callback();
  };
  window.addEventListener(STORAGE_EVENT, callback);
  window.addEventListener("storage", onStorage);
  return () => {
    window.removeEventListener(STORAGE_EVENT, callback);
    window.removeEventListener("storage", onStorage);
  };
}

function applyTheme(theme: Theme): void {
  if (typeof document === "undefined") return;
  document.documentElement.setAttribute("data-theme", theme);
  try {
    window.localStorage.setItem(THEME_STORAGE_KEY, theme);
  } catch {
    // ignore persistence failure — DOM attribute still updated.
  }
  // Notify any other useTheme consumers in the same tab so all toggles
  // re-render together.
  window.dispatchEvent(new Event(STORAGE_EVENT));
}

/**
 * Returns the current theme plus actions to change it.
 *
 * `hydrated` flips to `true` once we know the client value matches the
 * server-rendered value. Because we read from `data-theme` on `<html>`
 * (which the inline init script set before hydration), there is no
 * server/client mismatch — `hydrated` is effectively always true after
 * the first commit. It is preserved as a stable API for callers that
 * want to defer rendering theme-dependent UI.
 */
export function useTheme() {
  const theme = useSyncExternalStore<Theme>(
    subscribe,
    readDomTheme,
    () => "dark"
  );

  const setTheme = useCallback((next: Theme) => {
    applyTheme(next);
  }, []);

  const toggle = useCallback(() => {
    const current = readDomTheme();
    applyTheme(current === "dark" ? "light" : "dark");
  }, []);

  // After the first useSyncExternalStore subscription, the DOM is the
  // source of truth, so we are always "hydrated" once a client render
  // happens. The flag exists for symmetry with the previous API.
  return { theme, setTheme, toggle, hydrated: true };
}
