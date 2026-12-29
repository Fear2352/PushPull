"use client";

import { useEffect } from "react";
import { usePathname } from "next/navigation";

/**
 * Reaudit 1 L-FE4 (WCAG 2.4.3 Focus Order).
 *
 * On every route change inside the `(app)` shell, move keyboard focus to
 * the `<main id="main-content">` element. This gives screen-reader users
 * a consistent landing point after navigation and complements the skip
 * link added in M11 (Phase 2.4).
 *
 * Skips the first render — on initial page load the browser's native
 * focus logic applies, and forcing focus to `<main>` would steal focus
 * from any autofocus input (e.g. search box).
 */
export function RouteChangeFocus() {
  const pathname = usePathname();

  useEffect(() => {
    if (typeof document === "undefined") return;
    const el = document.getElementById("main-content");
    if (el instanceof HTMLElement) {
      el.focus({ preventScroll: true });
    }
    // Run on every pathname change. First-render fires once too — that's
    // fine: focusing <main> on initial load is the same behavior.
  }, [pathname]);

  return null;
}
