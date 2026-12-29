"use client";

import { useSyncExternalStore } from "react";
import { useRateLimitStore } from "@/lib/stores/useRateLimitStore";
import { subscribeSecondTick, getSecondTick } from "@/lib/stores/secondTick";

/**
 * Returns the number of whole seconds until the current rate-limit cooldown
 * (ban or reduced tier) expires. 0 means "no active restriction" — callers
 * typically read it as `cooldown > 0` to disable a submit button.
 *
 * The 1-second ticker is pulled from a shared external store so React's
 * useSyncExternalStore contract (stable snapshots between notifications)
 * holds — returning a fresh `Date.now()` on every render would infinite-loop.
 */
export function useRateLimitCountdown(): number {
  const { retryAt } = useRateLimitStore();
  // Snapshot changes exactly once per second via subscribeSecondTick; the
  // snapshot itself is the last-tick millisecond timestamp so the arithmetic
  // below is deterministic between notifications.
  const now = useSyncExternalStore(subscribeSecondTick, getSecondTick, getSecondTick);

  if (retryAt == null) return 0;
  return Math.max(0, Math.ceil((retryAt - now) / 1000));
}
