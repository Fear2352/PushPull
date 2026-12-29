import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { act, render, screen, cleanup, fireEvent } from "@testing-library/react";

// next/navigation mock — the SidebarProvider reads `usePathname` to auto-close
// the mobile drawer on navigation. The pathname is mutable so individual tests
// can simulate route changes.
let mockPathname = "/dashboard";

vi.mock("next/navigation", () => ({
  usePathname: () => mockPathname,
}));

import {
  Sidebar,
  SidebarContent,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarMobileClose,
  SidebarMobileTrigger,
  SidebarProvider,
  SidebarTrigger,
} from "@/components/ui/sidebar";

/**
 * Tests for the sidebar primitive. Verifies:
 *   1. Defaults to expanded.
 *   2. Toggle persists to localStorage under `sidebar-collapsed`.
 *   3. Restores prior state on remount.
 *   4. Badge content renders.
 *   5. Mobile drawer state machine (Phase 22.1).
 */

const STORAGE_KEY = "sidebar-collapsed";

function harness() {
  return (
    <SidebarProvider>
      <SidebarMobileTrigger data-testid="mobile-trigger" />
      <Sidebar data-testid="sb">
        <SidebarHeader>
          <span>Logo</span>
          <SidebarTrigger data-testid="trigger" />
          <SidebarMobileClose data-testid="mobile-close" />
        </SidebarHeader>
        <SidebarContent>
          <SidebarMenu>
            <SidebarMenuItem>
              <SidebarMenuButton label="Schedule" badge={3} />
            </SidebarMenuItem>
          </SidebarMenu>
        </SidebarContent>
      </Sidebar>
    </SidebarProvider>
  );
}

describe("Sidebar primitive", () => {
  beforeEach(() => {
    window.localStorage.clear();
    mockPathname = "/dashboard";
    document.body.style.overflow = "";
  });

  afterEach(() => {
    cleanup();
    document.body.style.overflow = "";
  });

  it("defaults to expanded (data-collapsed='false')", async () => {
    render(harness());
    // Wait for the hydration effect to fire.
    await act(async () => {});
    const sidebar = screen.getByTestId("sb");
    expect(sidebar.getAttribute("data-collapsed")).toBe("false");
  });

  it("clicking the trigger collapses and persists", async () => {
    render(harness());
    await act(async () => {});
    const trigger = screen.getByTestId("trigger");
    act(() => {
      trigger.click();
    });
    const sidebar = screen.getByTestId("sb");
    expect(sidebar.getAttribute("data-collapsed")).toBe("true");
    expect(window.localStorage.getItem(STORAGE_KEY)).toBe("1");
  });

  it("restores collapsed state from localStorage on remount", async () => {
    window.localStorage.setItem(STORAGE_KEY, "1");
    render(harness());
    await act(async () => {});
    const sidebar = screen.getByTestId("sb");
    expect(sidebar.getAttribute("data-collapsed")).toBe("true");
  });

  it("renders the badge content", async () => {
    render(harness());
    await act(async () => {});
    expect(screen.getByText("3")).toBeInTheDocument();
  });

  // ─── Phase 22.1: Mobile drawer behavior ───

  it("mobile drawer defaults to closed", async () => {
    render(harness());
    await act(async () => {});
    const sidebar = screen.getByTestId("sb");
    expect(sidebar.getAttribute("data-mobile-open")).toBe("false");
  });

  it("clicking the mobile trigger opens the drawer and locks body scroll", async () => {
    render(harness());
    await act(async () => {});
    const trigger = screen.getByTestId("mobile-trigger");
    act(() => {
      trigger.click();
    });
    const sidebar = screen.getByTestId("sb");
    expect(sidebar.getAttribute("data-mobile-open")).toBe("true");
    expect(document.body.style.overflow).toBe("hidden");
    expect(trigger.getAttribute("aria-expanded")).toBe("true");
  });

  it("clicking the mobile close button closes the drawer", async () => {
    render(harness());
    await act(async () => {});
    act(() => {
      screen.getByTestId("mobile-trigger").click();
    });
    expect(screen.getByTestId("sb").getAttribute("data-mobile-open")).toBe("true");
    act(() => {
      screen.getByTestId("mobile-close").click();
    });
    expect(screen.getByTestId("sb").getAttribute("data-mobile-open")).toBe("false");
    // Body scroll lock cleanup runs in the effect cleanup.
    expect(document.body.style.overflow).toBe("");
  });

  it("Escape key closes the drawer when open", async () => {
    render(harness());
    await act(async () => {});
    act(() => {
      screen.getByTestId("mobile-trigger").click();
    });
    expect(screen.getByTestId("sb").getAttribute("data-mobile-open")).toBe("true");
    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    });
    expect(screen.getByTestId("sb").getAttribute("data-mobile-open")).toBe("false");
  });

  it("Escape key is a no-op when the drawer is closed (does not interfere)", async () => {
    render(harness());
    await act(async () => {});
    // Should not throw and should leave state unchanged.
    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    });
    expect(screen.getByTestId("sb").getAttribute("data-mobile-open")).toBe("false");
  });

  it("clicking the backdrop closes the drawer", async () => {
    const { container } = render(harness());
    await act(async () => {});
    act(() => {
      screen.getByTestId("mobile-trigger").click();
    });
    const backdrop = container.querySelector(".app-sidebar-backdrop") as HTMLElement;
    expect(backdrop).not.toBeNull();
    expect(backdrop.getAttribute("data-mobile-open")).toBe("true");
    act(() => {
      fireEvent.click(backdrop);
    });
    expect(screen.getByTestId("sb").getAttribute("data-mobile-open")).toBe("false");
  });

  it("navigating to a new pathname auto-closes the drawer", async () => {
    const { rerender } = render(harness());
    await act(async () => {});
    act(() => {
      screen.getByTestId("mobile-trigger").click();
    });
    expect(screen.getByTestId("sb").getAttribute("data-mobile-open")).toBe("true");
    // Simulate Next.js route change. The provider's pathname effect should
    // detect the change and close the drawer.
    mockPathname = "/library";
    rerender(harness());
    await act(async () => {});
    expect(screen.getByTestId("sb").getAttribute("data-mobile-open")).toBe("false");
  });

  it("the mobile drawer state is independent of the desktop collapsed state", async () => {
    window.localStorage.setItem(STORAGE_KEY, "1");
    render(harness());
    await act(async () => {});
    const sidebar = screen.getByTestId("sb");
    // Restored desktop collapse state.
    expect(sidebar.getAttribute("data-collapsed")).toBe("true");
    // Mobile drawer still defaults closed.
    expect(sidebar.getAttribute("data-mobile-open")).toBe("false");
    // Opening the drawer does not change the persisted desktop collapse.
    act(() => {
      screen.getByTestId("mobile-trigger").click();
    });
    expect(sidebar.getAttribute("data-mobile-open")).toBe("true");
    expect(sidebar.getAttribute("data-collapsed")).toBe("true");
    expect(window.localStorage.getItem(STORAGE_KEY)).toBe("1");
  });
});
