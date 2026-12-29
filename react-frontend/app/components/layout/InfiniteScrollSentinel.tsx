"use client";

import { useEffect, useRef, type ReactNode } from "react";

/**
 * Reusable infinite-scroll sentinel driven by `IntersectionObserver`.
 *
 * Renders an aria-hidden 0-size `<div>` followed by optional
 * children (typically a spinner or an end-of-list message). When the
 * sentinel element enters the viewport — with a configurable margin
 * so the next page starts loading before the user hits the very
 * bottom — it fires `onIntersect()`.
 *
 * The effect is a pure subscription: it creates the observer,
 * subscribes to the sentinel, and cleans up on unmount or when
 * `enabled` flips to false. It never calls `setState`, which is why
 * it's allowed under React 19's `react-hooks/set-state-in-effect`
 * lint rule.
 *
 * `onIntersect` should be stable across renders (e.g.
 * `query.fetchNextPage` from TanStack Query's `useInfiniteQuery`,
 * which is memoized) — otherwise the effect re-subscribes on every
 * parent render. Wrap with `useCallback` at the call site if you
 * cannot guarantee stability.
 *
 * Today this is used only by the `/discover` page; it lives under
 * `components/layout/` because it's a layout primitive and the rework
 * plan calls out "reusable" as a deliberate choice (easier isolation
 * testing, cleaner lifecycle boundary).
 */
interface Props {
  onIntersect: () => void;
  enabled: boolean;
  rootMargin?: string;
  children?: ReactNode;
}

export function InfiniteScrollSentinel({
  onIntersect,
  enabled,
  rootMargin = "400px",
  children,
}: Props) {
  const sentinelRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!enabled) return;
    const el = sentinelRef.current;
    if (el === null) return;
    if (typeof IntersectionObserver === "undefined") return;

    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            onIntersect();
            break;
          }
        }
      },
      { rootMargin }
    );
    observer.observe(el);
    return () => {
      observer.disconnect();
    };
  }, [enabled, rootMargin, onIntersect]);

  return (
    <>
      <div
        ref={sentinelRef}
        aria-hidden="true"
        style={{ height: 1, width: "100%" }}
      />
      {children}
    </>
  );
}
