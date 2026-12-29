import { describe, it, expect, afterEach } from "vitest";
import { render, screen, cleanup, fireEvent } from "@testing-library/react";
import { PageHeader } from "@/components/ui/PageHeader";

afterEach(() => {
  cleanup();
});

describe("PageHeader", () => {
  it("renders the title and no info-popover when description is absent", () => {
    render(<PageHeader title="Library" />);
    expect(
      screen.getByRole("heading", { level: 1, name: "Library" }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /about library/i }),
    ).toBeNull();
  });

  it("collapses the description into an (i) info-popover next to the title", () => {
    render(
      <PageHeader
        title="Active Programs"
        description="Pin a program version to your schedule."
      />,
    );
    const trigger = screen.getByRole("button", {
      name: /about active programs/i,
    });
    expect(trigger).toBeInTheDocument();
    expect(trigger.getAttribute("aria-expanded")).toBe("false");
    // Card is rendered in the DOM for hover/focus-within to reveal via CSS —
    // the `data-open` attribute flips on click so it stays open for tap users.
    const card = screen.getByRole("tooltip");
    expect(card).toHaveTextContent("Pin a program version to your schedule.");
    expect(card.getAttribute("data-open")).toBe("false");
  });

  it("toggles the info-popover open/closed on click and closes on Escape", () => {
    render(<PageHeader title="Library" description="Your assets." />);
    const trigger = screen.getByRole("button", { name: /about library/i });

    fireEvent.click(trigger);
    expect(trigger.getAttribute("aria-expanded")).toBe("true");
    expect(screen.getByRole("tooltip").getAttribute("data-open")).toBe("true");

    fireEvent.keyDown(document, { key: "Escape" });
    expect(trigger.getAttribute("aria-expanded")).toBe("false");
    expect(screen.getByRole("tooltip").getAttribute("data-open")).toBe("false");
  });

  it("renders `actions` right of the title + `social` before `actions` in the right slot", () => {
    const { container } = render(
      <PageHeader
        title="Workout"
        social={<button type="button">Star</button>}
        actions={<button type="button">Edit</button>}
      />,
    );
    const right = container.querySelector(".page-header-right");
    expect(right).not.toBeNull();
    const social = right?.querySelector(".page-header-social");
    const actions = right?.querySelector(".page-header-actions");
    expect(social).not.toBeNull();
    expect(actions).not.toBeNull();
    // DOM order: social first, actions after.
    const children = Array.from(right?.children ?? []);
    expect(children.indexOf(social as Element)).toBeLessThan(
      children.indexOf(actions as Element),
    );
  });

  it("renders `subtitle` when provided and skips it when absent", () => {
    const { rerender } = render(
      <PageHeader title="Log" subtitle="Logged at 10:00 AM" />,
    );
    expect(screen.getByText("Logged at 10:00 AM")).toBeInTheDocument();

    rerender(<PageHeader title="Log" />);
    expect(screen.queryByText("Logged at 10:00 AM")).toBeNull();
  });
});
