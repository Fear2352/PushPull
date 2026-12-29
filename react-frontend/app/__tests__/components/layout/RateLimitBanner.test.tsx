import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { render, screen, cleanup, fireEvent } from "@testing-library/react";
import { act } from "react";

import { RateLimitBanner } from "@/components/layout/RateLimitBanner";
import {
  rateLimitStore,
  ingestRateLimitHeaders,
} from "@/lib/stores/useRateLimitStore";

describe("RateLimitBanner", () => {
  beforeEach(() => {
    rateLimitStore.reset();
  });

  afterEach(() => {
    cleanup();
    rateLimitStore.reset();
  });

  it("renders nothing on the normal tier", () => {
    render(<RateLimitBanner />);
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("renders nothing on reduced_1 (toast tier)", () => {
    act(() => {
      ingestRateLimitHeaders({
        "X-RateLimit-Tier": "reduced_1",
        "X-RateLimit-Limit": "60",
      });
    });
    render(<RateLimitBanner />);
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("renders the banner on reduced_2 with copy", () => {
    act(() => {
      ingestRateLimitHeaders({
        "X-RateLimit-Tier": "reduced_2",
        "X-RateLimit-Limit": "30",
        "Retry-After": "60",
      });
    });
    render(<RateLimitBanner />);
    const banner = screen.getByRole("status");
    expect(banner).toBeInTheDocument();
    expect(banner).toHaveAttribute("data-tier", "reduced_2");
    expect(banner).toHaveTextContent(/temporarily limited/i);
  });

  it("dismiss hides banner while the same tier is active", () => {
    act(() => {
      ingestRateLimitHeaders({
        "X-RateLimit-Tier": "reduced_2",
        "X-RateLimit-Limit": "30",
      });
    });
    render(<RateLimitBanner />);
    fireEvent.click(screen.getByLabelText(/dismiss rate-limit banner/i));
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("re-appears when the tier escalates after a dismissal", () => {
    act(() => {
      ingestRateLimitHeaders({
        "X-RateLimit-Tier": "reduced_2",
        "X-RateLimit-Limit": "30",
      });
    });
    render(<RateLimitBanner />);
    fireEvent.click(screen.getByLabelText(/dismiss rate-limit banner/i));
    expect(screen.queryByRole("status")).toBeNull();

    act(() => {
      ingestRateLimitHeaders({
        "X-RateLimit-Tier": "reduced_3",
        "X-RateLimit-Limit": "15",
      });
    });
    const banner = screen.getByRole("status");
    expect(banner).toHaveAttribute("data-tier", "reduced_3");
  });

  it("does not render on the banned tier (modal handles it)", () => {
    act(() => {
      ingestRateLimitHeaders({
        "X-RateLimit-Tier": "banned",
        "Retry-After": "1800",
      });
    });
    render(<RateLimitBanner />);
    expect(screen.queryByRole("status")).toBeNull();
  });
});
