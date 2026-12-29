import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";
import { act } from "react";

import { RateLimitModal } from "@/components/layout/RateLimitModal";
import {
  rateLimitStore,
  ingestRateLimitHeaders,
} from "@/lib/stores/useRateLimitStore";

describe("RateLimitModal", () => {
  beforeEach(() => {
    rateLimitStore.reset();
  });

  afterEach(() => {
    cleanup();
    rateLimitStore.reset();
  });

  it("renders nothing on normal / reduced tiers", () => {
    render(<RateLimitModal />);
    expect(screen.queryByRole("alertdialog")).toBeNull();

    act(() => {
      ingestRateLimitHeaders({
        "X-RateLimit-Tier": "reduced_3",
        "X-RateLimit-Limit": "15",
      });
    });
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });

  it("renders the modal on the banned tier with action buttons", () => {
    act(() => {
      ingestRateLimitHeaders({
        "X-RateLimit-Tier": "banned",
        "Retry-After": "1800",
      });
    });
    render(<RateLimitModal />);
    const dialog = screen.getByRole("alertdialog");
    expect(dialog).toBeInTheDocument();
    expect(dialog).toHaveTextContent(/too many requests/i);
    expect(screen.getByRole("button", { name: /log out/i })).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /go to homepage/i }),
    ).toBeInTheDocument();
  });

  it("is not dismissible by clicking the backdrop", () => {
    act(() => {
      ingestRateLimitHeaders({
        "X-RateLimit-Tier": "banned",
        "Retry-After": "1800",
      });
    });
    render(<RateLimitModal />);
    // Backdrop has no click handler at all — the element doesn't expose any
    // dismissal affordance. Confirming by asserting the dialog still renders
    // after an attempted backdrop click.
    const dialog = screen.getByRole("alertdialog");
    dialog.parentElement?.click();
    expect(screen.getByRole("alertdialog")).toBeInTheDocument();
  });
});
