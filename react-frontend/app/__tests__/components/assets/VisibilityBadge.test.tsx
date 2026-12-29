import { describe, it, expect, afterEach } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";
import { VisibilityBadge } from "@/components/assets/VisibilityBadge";

describe("VisibilityBadge", () => {
  afterEach(() => cleanup());

  it("renders Public for visibility=public", () => {
    const { container } = render(<VisibilityBadge visibility="public" />);
    expect(screen.getByText("Public")).toBeInTheDocument();
    expect(container.querySelector('[data-visibility="public"]')).toBeTruthy();
  });

  it("renders Unlisted for visibility=unlisted", () => {
    const { container } = render(<VisibilityBadge visibility="unlisted" />);
    expect(screen.getByText("Unlisted")).toBeInTheDocument();
    expect(
      container.querySelector('[data-visibility="unlisted"]')
    ).toBeTruthy();
  });

  it("renders Private for visibility=private", () => {
    const { container } = render(<VisibilityBadge visibility="private" />);
    expect(screen.getByText("Private")).toBeInTheDocument();
    expect(container.querySelector('[data-visibility="private"]')).toBeTruthy();
  });

  it("falls back to Private for an unknown visibility string", () => {
    render(<VisibilityBadge visibility="banana" />);
    expect(screen.getByText("Private")).toBeInTheDocument();
  });
});
