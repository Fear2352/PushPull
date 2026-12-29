import { describe, it, expect, vi, afterEach } from "vitest";
import { render, cleanup, act } from "@testing-library/react";

// usePathname is mocked so the test can simulate a route change.
const mockUsePathname = vi.fn(() => "/dashboard");
vi.mock("next/navigation", () => ({
  usePathname: () => mockUsePathname(),
}));

import { RouteChangeFocus } from "@/components/layout/RouteChangeFocus";

describe("RouteChangeFocus (Reaudit 1 L-FE4)", () => {
  afterEach(() => {
    cleanup();
    mockUsePathname.mockReset();
    mockUsePathname.mockReturnValue("/dashboard");
  });

  it("focuses #main-content after mount", () => {
    const main = document.createElement("main");
    main.id = "main-content";
    main.tabIndex = -1;
    document.body.appendChild(main);

    render(<RouteChangeFocus />);

    expect(document.activeElement).toBe(main);

    document.body.removeChild(main);
  });

  it("refocuses #main-content on pathname change", () => {
    const main = document.createElement("main");
    main.id = "main-content";
    main.tabIndex = -1;
    document.body.appendChild(main);

    const { rerender } = render(<RouteChangeFocus />);
    expect(document.activeElement).toBe(main);

    // Blur to something else, then simulate navigation.
    const other = document.createElement("button");
    document.body.appendChild(other);
    other.focus();
    expect(document.activeElement).toBe(other);

    mockUsePathname.mockReturnValue("/schedule");
    act(() => {
      rerender(<RouteChangeFocus />);
    });

    expect(document.activeElement).toBe(main);

    document.body.removeChild(main);
    document.body.removeChild(other);
  });

  it("is a no-op when #main-content is not present", () => {
    // No #main-content element. The effect should not throw.
    expect(() => render(<RouteChangeFocus />)).not.toThrow();
  });
});
