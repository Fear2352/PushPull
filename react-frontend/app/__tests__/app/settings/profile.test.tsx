import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

vi.mock("@/lib/context/AuthContext", () => ({
  useAuth: () => ({
    user: {
      id: 1,
      username: "qa-user",
      email: "qa@pushpull.local",
      email_verified_at: "2026-01-01T00:00:00Z",
      bio: "Seeded QA user.",
    },
    loading: false,
    updateUser: vi.fn(),
    login: vi.fn(),
    logout: vi.fn(),
    register: vi.fn(),
  }),
}));

vi.mock("@/lib/api/auth", () => ({
  updateAuthProfile: vi.fn(),
}));

vi.mock("@/lib/hooks/useSearchHistory", () => ({
  useSearchHistory: () => ({
    history: [],
    isLoaded: true,
    addQuery: vi.fn(),
    removeQuery: vi.fn(),
    clearHistory: vi.fn(),
  }),
}));

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));

import ProfileSettingsPage from "@/app/(app)/settings/profile/page";

function harness() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  function Wrapper({ children }: { children: React.ReactNode }) {
    return (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    );
  }
  return { Wrapper };
}

describe("ProfileSettingsPage", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });
  afterEach(() => {
    cleanup();
  });

  it("renders username and email as <p>, not <input> (Phase 12.2)", () => {
    const { Wrapper } = harness();
    render(<ProfileSettingsPage />, { wrapper: Wrapper });

    // No readonly inputs for identity fields.
    const readOnlyInputs = document.querySelectorAll(
      "input[readonly], input[aria-readonly='true']",
    );
    expect(readOnlyInputs.length).toBe(0);

    // Username is a <p> inside a .settings-readonly-field.
    const usernameValue = screen.getByText("qa-user");
    expect(usernameValue.tagName).toBe("P");
    expect(
      usernameValue.closest(".settings-readonly-field"),
    ).not.toBeNull();

    // Email is also a <p>.
    const emailValue = screen.getByText("qa@pushpull.local");
    expect(emailValue.tagName).toBe("P");
  });

  it("places the Verified badge in the same flex row as the email <p> (Phase 12.2)", () => {
    const { Wrapper } = harness();
    render(<ProfileSettingsPage />, { wrapper: Wrapper });

    const emailValue = screen.getByText("qa@pushpull.local");
    const row = emailValue.closest(".settings-readonly-row");
    expect(row).not.toBeNull();
    const badge = row!.querySelector(".settings-email-status--verified");
    expect(badge).not.toBeNull();
    expect(badge!.textContent).toMatch(/Verified/);
  });

  it("renders the Search history section (relocated from Appearance in Phase 12.3)", () => {
    const { Wrapper } = harness();
    render(<ProfileSettingsPage />, { wrapper: Wrapper });

    expect(
      screen.getByRole("heading", { level: 2, name: /Search history/i }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /Clear search history/i }),
    ).toBeInTheDocument();
  });
});
