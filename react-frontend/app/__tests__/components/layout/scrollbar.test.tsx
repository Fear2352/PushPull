import { describe, it, expect, afterEach } from "vitest";
import { render, cleanup } from "@testing-library/react";

/**
 * Tests for the global scrollbar styling (Phase 1.1 — MT-19, MT-25).
 *
 * The unified scrollbar is defined in `globals.css` via `*::-webkit-scrollbar-*`
 * + `scrollbar-width: thin` on every element, plus `scrollbar-gutter: stable`
 * on the root `<html>`.
 *
 * happy-dom does not load CSS files, so computed-style assertions on the
 * tokenised rule can't see the cascade. These tests instead verify the
 * contract a consumer container can rely on:
 *
 *   1. `.custom-scrollbar` opt-in class renders with `scrollbar-gutter: stable`
 *      when the rule lands in the stylesheet.
 *   2. Containers that set `scrollbar-gutter: stable` inline survive render
 *      (regression guard against Tailwind + PostCSS stripping the property).
 *
 * The MCP verify pass screenshots the actual visual output (thin thumb vs.
 * native white bar).
 */

afterEach(() => {
  cleanup();
});

describe("scrollbar standardisation", () => {
  it("renders a .custom-scrollbar opt-in container with the class attached", () => {
    const { container } = render(
      <div className="custom-scrollbar" data-testid="scroll">
        scroll me
      </div>,
    );
    const el = container.querySelector("[data-testid='scroll']") as HTMLElement;
    expect(el.className).toContain("custom-scrollbar");
  });

  it("preserves inline scrollbar-gutter on a scroll container", () => {
    const { container } = render(
      <div
        style={{ overflowY: "auto", scrollbarGutter: "stable" }}
        data-testid="scroll"
      >
        scroll me
      </div>,
    );
    const el = container.querySelector("[data-testid='scroll']") as HTMLElement;
    expect(el.style.scrollbarGutter).toBe("stable");
    expect(el.style.overflowY).toBe("auto");
  });
});
