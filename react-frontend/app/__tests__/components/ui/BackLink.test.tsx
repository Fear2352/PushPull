import { describe, it, expect, afterEach } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";
import { BackLink } from "@/components/ui/BackLink";

afterEach(() => {
  cleanup();
});

describe("BackLink", () => {
  it("renders an arrow icon and the label", () => {
    render(<BackLink href="/library" label="library" />);
    const link = screen.getByRole("link", { name: /back to library/i });
    expect(link).toBeInTheDocument();
    // Lucide renders the icon as an inline <svg>. `aria-hidden` keeps it
    // out of the accessible name; we confirm it renders in the DOM.
    expect(link.querySelector("svg")).not.toBeNull();
  });

  it("wires the href through to the underlying anchor", () => {
    render(<BackLink href="/library/exercises" label="exercises" />);
    const link = screen.getByRole("link", { name: /back to exercises/i });
    expect(link.getAttribute("href")).toBe("/library/exercises");
  });

  it("uses the shared `.back-link` class", () => {
    render(<BackLink href="/library" label="library" />);
    const link = screen.getByRole("link", { name: /back to library/i });
    expect(link.className).toContain("back-link");
  });
});
