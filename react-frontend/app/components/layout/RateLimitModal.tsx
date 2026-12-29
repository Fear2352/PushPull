"use client";

import { useEffect, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import {
  rateLimitStore,
  useRateLimitStore,
} from "@/lib/stores/useRateLimitStore";
import { subscribeSecondTick, getSecondTick } from "@/lib/stores/secondTick";
import apiClient from "@/lib/api/apiConfig";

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
 * Full-page overlay shown while the backend has us in the `banned` tier.
 * Blocks all interaction with the app — only Log out, Go to homepage, and
 * the countdown-to-unban are available. Auto-dismisses when the countdown
 * reaches 0 (the store's `clearIfExpired` flips the tier back to `normal`).
 *
 * Unlike `RateLimitBanner`, this is NOT dismissible by the user — the ban
 * is enforced at the backend and any API call during the window returns
 * 429 immediately.
 */
export function RateLimitModal() {
  const state = useRateLimitStore();
  const now = useNow();

  // Poll `clearIfExpired` during render — if the countdown hits 0 the store
  // flips to normal, which re-renders and unmounts the modal.
  if (state.tier === "banned") {
    rateLimitStore.clearIfExpired();
  }

  // Lock body scroll while the ban is active.
  useEffect(() => {
    if (state.tier !== "banned") return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prev;
    };
  }, [state.tier]);

  if (typeof document === "undefined") return null;
  if (state.tier !== "banned") return null;

  const remainingMs = state.retryAt != null ? state.retryAt - now : null;
  const countdown = remainingMs != null ? formatCountdown(remainingMs) : "—:——";

  async function handleLogout() {
    try {
      await apiClient.post("/auth/logout");
    } catch {
      // Ignore — the session may already be gone; nav below still fires.
    }
    if (typeof window !== "undefined") {
      window.location.href = "/login";
    }
  }

  function handleHome() {
    if (typeof window !== "undefined") {
      window.location.href = "/";
    }
  }

  return createPortal(
    <div
      className="rate-limit-modal-backdrop"
      role="alertdialog"
      aria-modal="true"
      aria-labelledby="rate-limit-modal-title"
      aria-describedby="rate-limit-modal-message"
    >
      <div className="rate-limit-modal">
        <h2 id="rate-limit-modal-title" className="rate-limit-modal-title">
          Too many requests
        </h2>
        <p id="rate-limit-modal-message" className="rate-limit-modal-message">
          You&apos;ve been temporarily blocked for sending too many requests.
          Access will be restored automatically — no action needed.
        </p>
        <div className="rate-limit-modal-countdown" aria-live="polite">
          {countdown}
        </div>
        <div className="rate-limit-modal-actions">
          <button type="button" className="btn-ghost" onClick={handleHome}>
            Go to homepage
          </button>
          <button type="button" className="btn-primary" onClick={handleLogout}>
            Log out
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
