import { describe, it, expect, afterEach } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";
import { RepoAboutCard } from "@/components/vcs/RepoAboutCard";

describe("RepoAboutCard", () => {
  afterEach(() => cleanup());

  it("renders full description when provided (no truncation)", () => {
    const long =
      "A very long repository description that would be truncated " +
      "in the old info-popover wrapper but renders in full inside the " +
      "About card per GitHub convention.";
    render(
      <RepoAboutCard
        description={long}
        starsCount={42}
        forksCount={3}
      />,
    );
    expect(screen.getByText(long)).toBeInTheDocument();
  });

  it("renders the empty state when description is null", () => {
    render(<RepoAboutCard description={null} starsCount={0} />);
    expect(screen.getByText(/no description/i)).toBeInTheDocument();
  });

  it("renders the empty state when description is an empty string", () => {
    render(<RepoAboutCard description="" starsCount={0} />);
    expect(screen.getByText(/no description/i)).toBeInTheDocument();
  });

  it("renders star count + pluralisation", () => {
    const { rerender } = render(
      <RepoAboutCard description="x" starsCount={1} />,
    );
    expect(screen.getByText("1")).toBeInTheDocument();
    expect(screen.getByText("star")).toBeInTheDocument();

    rerender(<RepoAboutCard description="x" starsCount={7} />);
    expect(screen.getByText("7")).toBeInTheDocument();
    expect(screen.getByText("stars")).toBeInTheDocument();
  });

  it("renders fork count only when forksCount is provided", () => {
    const { rerender } = render(
      <RepoAboutCard description="x" starsCount={0} />,
    );
    expect(screen.queryByText(/fork/i)).not.toBeInTheDocument();

    rerender(<RepoAboutCard description="x" starsCount={0} forksCount={2} />);
    expect(screen.getByText("2")).toBeInTheDocument();
    expect(screen.getByText("forks")).toBeInTheDocument();
  });

  it("renders the footer slot below the counters", () => {
    render(
      <RepoAboutCard
        description="x"
        starsCount={0}
        footer={<div data-testid="footer-slot">extra content</div>}
      />,
    );
    expect(screen.getByTestId("footer-slot")).toBeInTheDocument();
  });
});
