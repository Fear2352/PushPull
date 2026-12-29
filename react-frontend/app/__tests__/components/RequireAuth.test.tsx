import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, waitFor, cleanup } from "@testing-library/react";
import type { User } from "@/lib/types";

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

import { AuthProvider } from "@/lib/context/AuthContext";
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

const unverified: User = { ...verified, email_verified_at: null };

describe("RequireAuth", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    replace.mockClear();
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("shows a loading spinner while the session restore is pending", async () => {
    // Never resolve — the provider stays in `loading=true`.
    vi.mocked(authApi.getAuthUser).mockReturnValue(new Promise(() => {}));

    render(
      <AuthProvider>
        <RequireAuth>
          <p>secret</p>
        </RequireAuth>
      </AuthProvider>
    );

    expect(screen.getByRole("status")).toBeInTheDocument();
    expect(screen.queryByText("secret")).not.toBeInTheDocument();
    expect(replace).not.toHaveBeenCalled();
  });

  it("redirects unauthenticated visitors to /login", async () => {
    vi.mocked(authApi.getAuthUser).mockRejectedValue({
      response: { status: 401 },
    });

    render(
      <AuthProvider>
        <RequireAuth>
          <p>secret</p>
        </RequireAuth>
      </AuthProvider>
    );

    await waitFor(() => expect(replace).toHaveBeenCalledWith("/login"));
    expect(screen.queryByText("secret")).not.toBeInTheDocument();
  });

  it("redirects unverified users to /verify-email", async () => {
    vi.mocked(authApi.getAuthUser).mockResolvedValue({
      data: { data: unverified },
    } as Awaited<ReturnType<typeof authApi.getAuthUser>>);

    render(
      <AuthProvider>
        <RequireAuth>
          <p>secret</p>
        </RequireAuth>
      </AuthProvider>
    );

    await waitFor(() =>
      expect(replace).toHaveBeenCalledWith("/verify-email")
    );
    expect(screen.queryByText("secret")).not.toBeInTheDocument();
  });

  it("renders children when the user is verified", async () => {
    vi.mocked(authApi.getAuthUser).mockResolvedValue({
      data: { data: verified },
    } as Awaited<ReturnType<typeof authApi.getAuthUser>>);

    render(
      <AuthProvider>
        <RequireAuth>
          <p>secret content</p>
        </RequireAuth>
      </AuthProvider>
    );

    await waitFor(() =>
      expect(screen.getByText("secret content")).toBeInTheDocument()
    );
    expect(replace).not.toHaveBeenCalled();
  });
});
