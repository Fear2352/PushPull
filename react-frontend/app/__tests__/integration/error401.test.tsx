import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, waitFor, cleanup, act } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { User } from "@/lib/types";

// Capture the router mock before importing components.
const replace = vi.fn();
vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace, push: vi.fn(), back: vi.fn() }),
}));

vi.mock("@/lib/api/auth", () => ({
  getAuthUser: vi.fn(),
  getCsrfCookie: vi.fn(),
  login: vi.fn(),
  logout: vi.fn(),
  register: vi.fn(),
  verifyLoginOtp: vi.fn(),
  isLoginOtpRequired: () => false,
}));

import { AuthProvider, AUTH_UNAUTHORIZED_EVENT } from "@/lib/context/AuthContext";
import { RequireAuth } from "@/components/auth/RequireAuth";
import * as authApi from "@/lib/api/auth";

const verified: User = {
  id: 1,
  username: "alex",
  email: "alex@example.com",
  email_verified_at: "2026-04-01T00:00:00.000Z",
  bio: null,
  created_at: "2026-04-01T00:00:00.000Z",
  email_otp_enabled: false,
  two_factor_confirmed: false,
};

function App({ children }: { children: React.ReactNode }) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return (
    <QueryClientProvider client={client}>
      <AuthProvider>
        <RequireAuth>{children}</RequireAuth>
      </AuthProvider>
    </QueryClientProvider>
  );
}

describe("401 integration: auth clear + redirect", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    replace.mockClear();
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("renders children when authenticated", async () => {
    vi.mocked(authApi.getAuthUser).mockResolvedValue({
      data: { data: verified },
    } as Awaited<ReturnType<typeof authApi.getAuthUser>>);

    render(
      <App>
        <p>protected content</p>
      </App>
    );

    await waitFor(() => {
      expect(screen.getByText("protected content")).toBeInTheDocument();
    });
    expect(replace).not.toHaveBeenCalled();
  });

  it("clears auth state and redirects to /login when AUTH_UNAUTHORIZED_EVENT fires", async () => {
    vi.mocked(authApi.getAuthUser).mockResolvedValue({
      data: { data: verified },
    } as Awaited<ReturnType<typeof authApi.getAuthUser>>);

    render(
      <App>
        <p>protected content</p>
      </App>
    );

    // Wait for authenticated state.
    await waitFor(() => {
      expect(screen.getByText("protected content")).toBeInTheDocument();
    });

    // Simulate the event that the 401 axios interceptor dispatches.
    act(() => {
      window.dispatchEvent(new CustomEvent(AUTH_UNAUTHORIZED_EVENT));
    });

    // RequireAuth detects user === null → redirects.
    await waitFor(() => {
      expect(replace).toHaveBeenCalledWith("/login");
    });
    expect(screen.queryByText("protected content")).not.toBeInTheDocument();
  });

  it("redirects to /login on initial session probe failure (401)", async () => {
    vi.mocked(authApi.getAuthUser).mockRejectedValue({
      response: { status: 401, data: {} },
    });

    render(
      <App>
        <p>protected content</p>
      </App>
    );

    await waitFor(() => {
      expect(replace).toHaveBeenCalledWith("/login");
    });
    expect(screen.queryByText("protected content")).not.toBeInTheDocument();
  });

  it("shows loading spinner while session restore is in flight", () => {
    // Never-resolving promise keeps loading=true.
    vi.mocked(authApi.getAuthUser).mockReturnValue(new Promise(() => {}));

    render(
      <App>
        <p>protected content</p>
      </App>
    );

    expect(screen.getByRole("status")).toBeInTheDocument();
    expect(screen.queryByText("protected content")).not.toBeInTheDocument();
    expect(replace).not.toHaveBeenCalled();
  });
});
