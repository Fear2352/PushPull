import { describe, it, expect, afterEach } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";
import { ForkBadge } from "@/components/assets/ForkBadge";

describe("ForkBadge", () => {
  afterEach(() => cleanup());

  it("renders a link to the origin when forkedOrigin is provided", () => {
    render(
      <ForkBadge
        forkedOrigin={{
          url: "/library/exercises/42",
          creatorUsername: "alex",
          name: "Bench Press",
        }}
      />
    );
    const link = screen.getByRole("link");
    expect(link).toHaveAttribute("href", "/library/exercises/42");
    expect(link).toHaveTextContent("@alex/Bench Press");
  });

  it("renders an orphan label when forkedOrigin is null", () => {
    render(<ForkBadge forkedOrigin={null} />);
    expect(screen.getByText("Forked")).toBeInTheDocument();
    expect(screen.queryByRole("link")).toBeNull();
  });
});
