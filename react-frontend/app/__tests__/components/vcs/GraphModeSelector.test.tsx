import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, fireEvent, cleanup } from "@testing-library/react";
import { GraphModeSelector } from "@/components/vcs/GraphModeSelector";

describe("GraphModeSelector", () => {
  afterEach(() => cleanup());

  it("renders View and Compare", () => {
    render(<GraphModeSelector mode="view" onModeChange={() => {}} />);
    expect(screen.getByRole("tab", { name: /view/i })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: /compare/i })).toBeInTheDocument();
  });

  it("does not render Merge or Squash (UI Polish Phase 63 — MT-182 feature removal)", () => {
    render(<GraphModeSelector mode="view" onModeChange={() => {}} />);
    expect(screen.queryByRole("tab", { name: /merge/i })).not.toBeInTheDocument();
    expect(screen.queryByRole("tab", { name: /squash/i })).not.toBeInTheDocument();
  });

  it("marks the active mode with aria-selected", () => {
    render(<GraphModeSelector mode="compare" onModeChange={() => {}} />);
    const view = screen.getByRole("tab", { name: /view/i });
    const compare = screen.getByRole("tab", { name: /compare/i });
    expect(view).toHaveAttribute("aria-selected", "false");
    expect(compare).toHaveAttribute("aria-selected", "true");
  });

  it("calls onModeChange when a button is clicked", () => {
    const onModeChange = vi.fn();
    render(<GraphModeSelector mode="view" onModeChange={onModeChange} />);
    fireEvent.click(screen.getByRole("tab", { name: /compare/i }));
    expect(onModeChange).toHaveBeenCalledWith("compare");
  });
});
