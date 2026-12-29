"use client";

import { useSyncExternalStore } from "react";

/**
 * Fixed vocabulary from the backend's `X-RateLimit-Tier` header. Any other
 * value is ignored so unknown tiers from a future backend release can't
 * corrupt the UI.
 */
export type RateLimitTier =
  | "normal"
  | "reduced_1"
  | "reduced_2"
  | "reduced_3"
  | "banned";

export type RateLimitState = {
  tier: RateLimitTier;
  limit: number | null;
  remaining: number | null;
  /**
   * Unix milliseconds when the current restriction lifts. Populated from
   * `Retry-After` (429 responses) or derived from `X-RateLimit-Reset` on
   * reduced tiers. `null` while the user is on the normal tier.
   */
  retryAt: number | null;
  /** Unix milliseconds of the most recent header observation. */
  lastSeen: number | null;
};

const INITIAL_STATE: RateLimitState = {
  tier: "normal",
  limit: null,
  remaining: null,
  retryAt: null,
  lastSeen: null,
};

type Listener = () => void;

let state: RateLimitState = INITIAL_STATE;
const listeners = new Set<Listener>();

function notify(): void {
  for (const listener of listeners) listener();
}

function setState(partial: Partial<RateLimitState>): void {
  const next = { ...state, ...partial };
  const changed =
    next.tier !== state.tier ||
    next.limit !== state.limit ||
    next.remaining !== state.remaining ||
    next.retryAt !== state.retryAt ||
    next.lastSeen !== state.lastSeen;
  if (!changed) return;
  state = next;
  notify();
}

/**
 * Headless store API — callable from axios interceptors and non-React code.
 * React components should consume via {@link useRateLimitStore}.
 */
export const rateLimitStore = {
  getState: (): RateLimitState => state,
  subscribe(listener: Listener): () => void {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
  /** Overwrite the observed tier + metadata. Called from the axios interceptor. */
  update(partial: Partial<RateLimitState>): void {
    setState({ ...partial, lastSeen: Date.now() });
  },
  /** Manually reset to the normal tier. Primarily used by tests. */
  reset(): void {
    state = INITIAL_STATE;
    notify();
  },
  /** Signal that the client-side countdown has elapsed; ignored if user is still banned per next response. */
  clearIfExpired(): void {
    if (state.retryAt != null && state.retryAt <= Date.now()) {
      setState({
        tier: "normal",
        limit: null,
        remaining: null,
        retryAt: null,
      });
    }
  },
};

function isKnownTier(tier: unknown): tier is RateLimitTier {
  return (
    tier === "normal" ||
    tier === "reduced_1" ||
    tier === "reduced_2" ||
    tier === "reduced_3" ||
    tier === "banned"
  );
}

/**
 * Parse the rate-limit headers off a response (if present) and push into the
 * store. Safe to call on every response — no-op if the headers are absent.
 *
 * `headers` is structurally whatever axios exposes, but we coerce to lowercase
 * keys before reading to match server-set capitalisation regardless of
 * transport.
 */
export function ingestRateLimitHeaders(
  headers: Record<string, unknown> | undefined | null,
): void {
  if (!headers) return;

  const lookup: Record<string, string | undefined> = {};
  for (const [key, value] of Object.entries(headers)) {
    if (typeof value === "string") {
      lookup[key.toLowerCase()] = value;
    }
  }

  const tierHeader = lookup["x-ratelimit-tier"];
  if (!tierHeader || !isKnownTier(tierHeader)) return;

  const limit = lookup["x-ratelimit-limit"];
  const remaining = lookup["x-ratelimit-remaining"];
  const retryAfter = lookup["retry-after"];

  const nowMs = Date.now();
  const retryAt = retryAfter != null
    ? nowMs + Math.max(1, Number.parseInt(retryAfter, 10) || 0) * 1000
    : tierHeader === "normal"
      ? null
      : state.retryAt;

  const parsedLimit = limit != null ? Number.parseInt(limit, 10) : NaN;
  const parsedRemaining = remaining != null ? Number.parseInt(remaining, 10) : NaN;

  rateLimitStore.update({
    tier: tierHeader,
    limit: Number.isFinite(parsedLimit) ? parsedLimit : null,
    remaining: Number.isFinite(parsedRemaining) ? parsedRemaining : null,
    retryAt,
  });
}

/**
 * React hook — subscribes via `useSyncExternalStore` so React 19 strict mode
 * doesn't double-subscribe and we never do setState-inside-useEffect.
 */
export function useRateLimitStore(): RateLimitState {
  return useSyncExternalStore(
    rateLimitStore.subscribe,
    rateLimitStore.getState,
    rateLimitStore.getState,
  );
}
