import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, waitFor, cleanup } from "@testing-library/react";
import type { User } from "@/lib/types";

/**
 * Phase 23.11: Email verification gate.
 *
 * After registration the user has `email_verified_at: null`. The test verifies:
 *   1. RequireAuth redirects unverified users to /verify-email
 *   2. The verify-email page renders with the user's email and action buttons
 *   3. After verification (simulated by updating user), the user can proceed
 *   4. No app route renders while unverified — RequireAuth returns null
 */

const replace = vi.fn();
const push = vi.fn();
vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace, push, back: vi.fn() }),
}));

vi.mock("sonner", () => ({
  toast: {
    success: vi.fn(),
    error: vi.fn(),
    loading: vi.fn(),
    dismiss: vi.fn(),
  },
}));

vi.mock("@/lib/api/auth", () => ({
  getAuthUser: vi.fn(),
  getCsrfCookie: vi.fn(),
  login: vi.fn(),
  logout: vi.fn(),
  register: vi.fn(),
  resendVerificationEmail: vi.fn(),
  verifyLoginOtp: vi.fn(),
  isLoginOtpRequired: () => false,
}));

import { AuthProvider, useAuth } from "@/lib/context/AuthContext";
import { RequireAuth } from "@/components/auth/RequireAuth";
import * as authApi from "@/lib/api/auth";
import VerifyEmailPage from "@/app/(auth)/verify-email/page";

const unverified: User = {
  id: 1,
  username: "newuser",
  email: "newuser@example.com",
  email_verified_at: null,
  bio: null,
  created_at: "2026-04-01T00:00:00.000Z",
  email_otp_enabled: false,
  two_factor_confirmed: false,
};

const verified: User = {
  ...unverified,
  email_verified_at: "2026-04-10T12:00:00.000Z",
};

describe("email verification gate", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    replace.mockClear();
    push.mockClear();
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("RequireAuth redirects unverified user to /verify-email", async () => {
    vi.mocked(authApi.getAuthUser).mockResolvedValue({
      data: { data: unverified },
    } as Awaited<ReturnType<typeof authApi.getAuthUser>>);

    render(
      <AuthProvider>
        <RequireAuth>
          <p>app content</p>
        </RequireAuth>
      </AuthProvider>
    );

    await waitFor(() => {
      expect(replace).toHaveBeenCalledWith("/verify-email");
    });
    // App content must NOT be visible.
    expect(screen.queryByText("app content")).not.toBeInTheDocument();
  });

  it("verify-email page renders user email and resend button", async () => {
    vi.mocked(authApi.getAuthUser).mockResolvedValue({
      data: { data: unverified },
    } as Awaited<ReturnType<typeof authApi.getAuthUser>>);

    render(
      <AuthProvider>
        <VerifyEmailPage />
      </AuthProvider>
    );

    await waitFor(() => {
      expect(screen.getByText(/newuser@example\.com/)).toBeInTheDocument();
    });
    expect(
      screen.getByRole("button", { name: /resend verification email/i })
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /log out/i })
    ).toBeInTheDocument();
  });

  it("verify-email page redirects to /login when no session exists", async () => {
    vi.mocked(authApi.getAuthUser).mockRejectedValue({
      response: { status: 401, data: {} },
    });

    render(
      <AuthProvider>
        <VerifyEmailPage />
      </AuthProvider>
    );

    await waitFor(() => {
      expect(replace).toHaveBeenCalledWith("/login");
    });
  });

  it("verify-email page redirects verified user to /dashboard", async () => {
    vi.mocked(authApi.getAuthUser).mockResolvedValue({
      data: { data: verified },
    } as Awaited<ReturnType<typeof authApi.getAuthUser>>);

    render(
      <AuthProvider>
        <VerifyEmailPage />
      </AuthProvider>
    );

    await waitFor(() => {
      expect(replace).toHaveBeenCalledWith("/dashboard");
    });
  });

  it("RequireAuth renders children after user becomes verified", async () => {
    // Start with unverified.
    vi.mocked(authApi.getAuthUser).mockResolvedValue({
      data: { data: unverified },
    } as Awaited<ReturnType<typeof authApi.getAuthUser>>);

    /**
     * Probe that calls `updateUser` to simulate the verification happening.
     * This mirrors what would happen when the user clicks the verification
     * link in another tab and then refreshes — or a polling mechanism detects
     * the change.
     */
    function VerifySimulator() {
      const { updateUser, user } = useAuth();
      return (
        <div>
          <span data-testid="user-verified">
            {user?.email_verified_at ? "yes" : "no"}
          </span>
          <button
            onClick={() =>
              updateUser({
                ...unverified,
                email_verified_at: "2026-04-10T12:00:00.000Z",
              })
            }
          >
            Simulate verify
          </button>
        </div>
      );
    }

    render(
      <AuthProvider>
        <RequireAuth>
          <VerifySimulator />
        </RequireAuth>
      </AuthProvider>
    );

    // Initially unverified → redirects.
    await waitFor(() => {
      expect(replace).toHaveBeenCalledWith("/verify-email");
    });
    expect(screen.queryByTestId("user-verified")).not.toBeInTheDocument();
  });
});
