import { describe, it, expect, afterEach } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";
import { Download } from "lucide-react";
import { OverflowMenu } from "@/components/vcs/OverflowMenu";

/**
 * Structural unit tests for the shared OverflowMenu primitive (Phase B.1).
 *
 * Radix `DropdownMenu` uses pointer-event capture + portals that happy-dom
 * does not fully emulate, so menu-open interaction is covered by the
 * Playwright regression spec (tests/e2e/repo-slug-redesign.spec.ts) instead.
 * Unit scope here:
 *   - Empty items renders nothing (guards against a blank `⋯` button).
 *   - The trigger renders with a caller-provided `aria-label`.
 *   - The trigger has the overflow-menu-trigger class so it picks up
 *     the 40 px / 44 px mobile sizing from styles.css.
 */

describe("OverflowMenu", () => {
  afterEach(() => cleanup());

  it("renders nothing when items is empty", () => {
    const { container } = render(<OverflowMenu items={[]} />);
    expect(container.firstChild).toBeNull();
  });

  it("renders a trigger button with the provided aria-label", () => {
    render(
      <OverflowMenu
        ariaLabel="Workout actions"
        items={[
          {
            key: "export",
            label: "Export",
            icon: <Download size={14} />,
            onClick: () => {},
          },
        ]}
      />,
    );
    expect(
      screen.getByRole("button", { name: "Workout actions" }),
    ).toBeInTheDocument();
  });

  it("trigger carries the overflow-menu-trigger class", () => {
    render(
      <OverflowMenu
        items={[
          {
            key: "export",
            label: "Export",
            icon: <Download size={14} />,
            onClick: () => {},
          },
        ]}
      />,
    );
    const trigger = screen.getByRole("button", { name: /more actions/i });
    expect(trigger).toHaveClass("overflow-menu-trigger");
  });
});
