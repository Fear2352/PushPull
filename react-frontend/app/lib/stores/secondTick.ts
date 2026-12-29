"use client";

/**
 * Shared 1-second ticker for useSyncExternalStore consumers. Returns the
 * most recent tick timestamp (ms) so `getSnapshot` stays referentially
 * stable between notifications — React's rule is that getSnapshot may only
 * return a new value when a listener has been called, otherwise the consumer
 * infinite-loops.
 *
 * There is one ticker per page; it only runs while at least one component is
 * subscribed. Use this instead of `setInterval(listener, 1000)` inside a
 * subscribe callback when your snapshot depends on the current wall clock.
 */

let currentTick = Date.now();
const listeners = new Set<() => void>();
let intervalId: ReturnType<typeof globalThis.setInterval> | null = null;

function startIfNeeded(): void {
  if (intervalId != null) return;
  intervalId = globalThis.setInterval(() => {
    currentTick = Date.now();
    for (const listener of listeners) listener();
  }, 1000);
}

function stopIfIdle(): void {
  if (intervalId != null && listeners.size === 0) {
    globalThis.clearInterval(intervalId);
    intervalId = null;
  }
}

export function subscribeSecondTick(listener: () => void): () => void {
  listeners.add(listener);
  startIfNeeded();
  return () => {
    listeners.delete(listener);
    stopIfIdle();
  };
}

export function getSecondTick(): number {
  return currentTick;
}
