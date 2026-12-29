import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { act, cleanup, render, within } from "@testing-library/react";

const pushMock = vi.fn();
const replaceMock = vi.fn();

vi.mock("next/navigation", () => ({
  usePathname: () => "/dashboard",
  useRouter: () => ({ push: pushMock, replace: replaceMock }),
}));

vi.mock("@/lib/context/AuthContext", () => ({
  useAuth: () => ({
    user: { username: "qa-user" },
    logout: vi.fn(),
  }),
}));

vi.mock("@/lib/hooks/useTheme", () => ({
  useTheme: () => ({ theme: "dark", toggle: vi.fn() }),
}));

vi.mock("@/lib/hooks/useDraftCounts", () => ({
  useDraftCounts: () => ({ workspace: 0, log: 0 }),
}));

import { AppSidebar } from "@/components/layout/AppSidebar";
import { SidebarProvider } from "@/components/ui/sidebar";

/**
 * Phase 24 regression coverage:
 *   24.3 — expanded branch renders the marketing-style `.nav-logo` wordmark
 *          (and omits the expanded-only legacy `.app-sidebar-logo-text`
 *          span that the rework removed).
 *   24.3 — collapsed branch renders the `.app-sidebar-logo-mark` "P".
 *   24.2 — collapsed branch renders the profile icon as a `<Link>` with
 *          aria-label="Profile" and href="/users/<username>".
 */

const STORAGE_KEY = "sidebar-collapsed";

function renderSidebar() {
  return render(
    <SidebarProvider>
      <AppSidebar />
    </SidebarProvider>,
  );
}

describe("AppSidebar — Phase 24 logo + profile icon rework", () => {
  beforeEach(() => {
    window.localStorage.clear();
    pushMock.mockClear();
    replaceMock.mockClear();
  });

  afterEach(() => {
    cleanup();
  });

  it("expanded state renders the marketing .nav-logo wordmark", async () => {
    renderSidebar();
    await act(async () => {});
    const sidebar = document.querySelector(".app-sidebar");
    expect(sidebar?.getAttribute("data-collapsed")).toBe("false");

    const wordmark = document.querySelector(
      ".app-sidebar-logo .nav-logo",
    );
    expect(wordmark).not.toBeNull();
    expect(wordmark?.textContent).toBe("PUSH-PULL.");

    const dot = wordmark?.querySelector(".nav-logo-dot");
    expect(dot).not.toBeNull();
    expect(dot?.textContent).toBe("-PULL.");
  });

  it("expanded state omits the legacy .app-sidebar-logo-text span", async () => {
    renderSidebar();
    await act(async () => {});
    expect(
      document.querySelector(".app-sidebar-logo-text"),
    ).toBeNull();
  });

  it("collapsed state renders the .app-sidebar-logo-mark with 'P'", async () => {
    window.localStorage.setItem(STORAGE_KEY, "1");
    renderSidebar();
    await act(async () => {});
    const sidebar = document.querySelector(".app-sidebar");
    expect(sidebar?.getAttribute("data-collapsed")).toBe("true");

    const mark = document.querySelector(".app-sidebar-logo-mark");
    expect(mark).not.toBeNull();
    expect(mark?.textContent).toBe("P");
  });

  it("collapsed state renders a profile Link with the correct href", async () => {
    window.localStorage.setItem(STORAGE_KEY, "1");
    renderSidebar();
    await act(async () => {});

    const footer = document.querySelector(".app-sidebar-footer");
    expect(footer).not.toBeNull();

    const profileLink = within(footer as HTMLElement).getByLabelText(
      "Profile",
    );
    expect(profileLink.tagName).toBe("A");
    expect(profileLink.getAttribute("href")).toBe("/users/qa-user");
  });

  it("expanded state omits the profile icon (the @username link already covers it)", async () => {
    renderSidebar();
    await act(async () => {});
    const footer = document.querySelector(".app-sidebar-footer");
    expect(footer).not.toBeNull();
    expect(
      within(footer as HTMLElement).queryByLabelText("Profile"),
    ).toBeNull();
    // The expanded branch renders the canonical @username link.
    expect(
      within(footer as HTMLElement).getByText("@qa-user"),
    ).toBeInTheDocument();
  });
});
