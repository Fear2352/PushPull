"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import {
  rateLimitStore,
  useRateLimitStore,
  type RateLimitTier,
} from "@/lib/stores/useRateLimitStore";
import { subscribeSecondTick, getSecondTick } from "@/lib/stores/secondTick";

// Tiers that should show the banner (reduced_2 / reduced_3). reduced_1 is
// handled by a soft toast (see emitRateLimitToastOnTransition); banned
// renders the full-page modal instead.
const BANNER_TIERS: readonly RateLimitTier[] = ["reduced_2", "reduced_3"];

/**
 * 1-second ticker via the shared secondTick store. `getSnapshot` must stay
 * referentially stable between notifications — using a fresh Date.now() on
 * every render infinite-loops useSyncExternalStore.
 */
function useNow(): number {
  return useSyncExternalStore(subscribeSecondTick, getSecondTick, getSecondTick);
}

function formatCountdown(msRemaining: number): string {
  const secs = Math.max(0, Math.ceil(msRemaining / 1000));
  const minutes = Math.floor(secs / 60);
  const seconds = secs % 60;
  return `${minutes}:${seconds.toString().padStart(2, "0")}`;
}

/**
 * Persistent banner at the top of the page whenever the backend tells us the
 * current tier is `reduced_2` or `reduced_3`. Dismissible per-session — the
 * next 429 or tier change re-renders it. Live countdown to the next tier
 * decay driven by `retryAt` from the store.
 *
 * Banned tier is handled by {@link RateLimitModal}, not here.
 */
export function RateLimitBanner() {
  const state = useRateLimitStore();
  const now = useNow();
  const [dismissedFor, setDismissedFor] = useState<RateLimitTier | null>(null);

  // Dismissal is scoped to the tier that was visible when the user dismissed —
  // any tier change (escalation or decay) reopens the banner. Derived during
  // render so there's no setState-inside-useEffect.
  const dismissed = dismissedFor === state.tier;

  if (!BANNER_TIERS.includes(state.tier)) return null;
  if (dismissed) return null;

  const remainingMs = state.retryAt != null ? state.retryAt - now : null;
  const countdown = remainingMs != null ? formatCountdown(remainingMs) : null;

  return (
    <div
      className="rate-limit-banner"
      role="status"
      aria-live="polite"
      data-tier={state.tier}
    >
      <div className="rate-limit-banner-inner">
        <span className="rate-limit-banner-dot" aria-hidden="true" />
        <span className="rate-limit-banner-text">
          Your request rate is temporarily limited.
          {countdown ? <> Resets in <strong>{countdown}</strong>.</> : null}
        </span>
        <button
          type="button"
          className="rate-limit-banner-dismiss"
          onClick={() => setDismissedFor(state.tier)}
          aria-label="Dismiss rate-limit banner"
        >
          ×
        </button>
      </div>
    </div>
  );
}

// ─── Tier-transition soft toast ──────────────────────────────────────────────

/**
 * Client-only side effect that fires a one-shot sonner toast whenever the
 * tier transitions from normal → reduced_1. Declared as a module singleton
 * so we don't multi-subscribe in strict mode.
 */
let toastSubscribed = false;
let lastTier: RateLimitTier = "normal";

export function startRateLimitToastNotifier(
  toast: (message: string) => void,
): () => void {
  if (toastSubscribed) return () => {};
  toastSubscribed = true;
  lastTier = rateLimitStore.getState().tier;

  const unsubscribe = rateLimitStore.subscribe(() => {
    const { tier } = rateLimitStore.getState();
    if (tier !== lastTier) {
      if (tier === "reduced_1" && lastTier === "normal") {
        toast("You're approaching your request limit. Please slow down.");
      }
      lastTier = tier;
    }
  });

  return () => {
    toastSubscribed = false;
    unsubscribe();
  };
}

/**
 * React component wrapper around {@link startRateLimitToastNotifier}. Mount
 * it once in the root layout so the soft toast fires without requiring every
 * page to opt in.
 */
export function RateLimitToastNotifier() {
  useEffect(() => {
    let cancelled = false;
    let unsubscribe: (() => void) | null = null;
    import("sonner").then((mod) => {
      if (cancelled) return;
      unsubscribe = startRateLimitToastNotifier(mod.toast.warning);
    });
    return () => {
      cancelled = true;
      unsubscribe?.();
    };
  }, []);
  return null;
}
