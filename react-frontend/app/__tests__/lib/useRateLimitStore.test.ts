import { describe, it, expect, beforeEach } from "vitest";
import {
  rateLimitStore,
  ingestRateLimitHeaders,
} from "@/lib/stores/useRateLimitStore";

describe("useRateLimitStore.ingestRateLimitHeaders", () => {
  beforeEach(() => {
    rateLimitStore.reset();
  });

  it("no-ops when headers are absent", () => {
    ingestRateLimitHeaders(undefined);
    expect(rateLimitStore.getState().tier).toBe("normal");
    expect(rateLimitStore.getState().lastSeen).toBeNull();
  });

  it("ignores unknown tier strings", () => {
    ingestRateLimitHeaders({
      "X-RateLimit-Tier": "wild",
      "X-RateLimit-Limit": "120",
    });
    expect(rateLimitStore.getState().tier).toBe("normal");
  });

  it("captures normal tier headers and resets retryAt", () => {
    ingestRateLimitHeaders({
      "X-RateLimit-Tier": "normal",
      "X-RateLimit-Limit": "120",
      "X-RateLimit-Remaining": "118",
    });
    const state = rateLimitStore.getState();
    expect(state.tier).toBe("normal");
    expect(state.limit).toBe(120);
    expect(state.remaining).toBe(118);
    expect(state.retryAt).toBeNull();
  });

  it("captures reduced_2 tier and remaining count", () => {
    ingestRateLimitHeaders({
      "x-ratelimit-tier": "reduced_2",
      "x-ratelimit-limit": "30",
      "x-ratelimit-remaining": "0",
      "retry-after": "12",
    });
    const state = rateLimitStore.getState();
    expect(state.tier).toBe("reduced_2");
    expect(state.limit).toBe(30);
    expect(state.remaining).toBe(0);
    expect(state.retryAt).not.toBeNull();
    // retryAt should be ~12s from now.
    expect(state.retryAt! - Date.now()).toBeGreaterThan(5_000);
    expect(state.retryAt! - Date.now()).toBeLessThanOrEqual(12_500);
  });

  it("captures banned tier with Retry-After driving retryAt", () => {
    ingestRateLimitHeaders({
      "X-RateLimit-Tier": "banned",
      "X-RateLimit-Limit": "0",
      "Retry-After": "1800",
    });
    const state = rateLimitStore.getState();
    expect(state.tier).toBe("banned");
    expect(state.limit).toBe(0);
    expect(state.retryAt).not.toBeNull();
    expect(state.retryAt! - Date.now()).toBeGreaterThan(1_790_000);
  });

  it("notifies subscribers on state change only", () => {
    let calls = 0;
    const unsub = rateLimitStore.subscribe(() => calls++);

    ingestRateLimitHeaders({
      "X-RateLimit-Tier": "reduced_1",
      "X-RateLimit-Limit": "60",
    });
    expect(calls).toBe(1);

    // Same tier + identical fields → no notification.
    ingestRateLimitHeaders({
      "X-RateLimit-Tier": "reduced_1",
      "X-RateLimit-Limit": "60",
    });
    expect(calls).toBe(1);

    unsub();
  });

  it("clearIfExpired drops to normal when retryAt is in the past", () => {
    ingestRateLimitHeaders({
      "X-RateLimit-Tier": "banned",
      "Retry-After": "1",
    });
    // Force retryAt into the past.
    rateLimitStore.update({ retryAt: Date.now() - 1000 });
    rateLimitStore.clearIfExpired();
    expect(rateLimitStore.getState().tier).toBe("normal");
    expect(rateLimitStore.getState().retryAt).toBeNull();
  });
});
