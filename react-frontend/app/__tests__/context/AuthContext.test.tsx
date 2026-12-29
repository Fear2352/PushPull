import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  render,
  renderHook,
  screen,
  waitFor,
  act,
  cleanup,
} from "@testing-library/react";
import type { ReactNode } from "react";
import type { User } from "@/lib/types";

// Mock the auth API module BEFORE importing the context. The context module
// captures references at import time, so the mocks must be in place first.
vi.mock("@/lib/api/auth", () => ({
  getAuthUser: vi.fn(),
  getCsrfCookie: vi.fn(),
  login: vi.fn(),
  logout: vi.fn(),
  register: vi.fn(),
  verifyLoginOtp: vi.fn(),
  verifyLogin2fa: vi.fn(),
  isLoginOtpRequired: () => false,
  isLoginTotpRequired: () => false,
}));

import {
  AuthProvider,
  AUTH_UNAUTHORIZED_EVENT,
  useAuth,
} from "@/lib/context/AuthContext";
import * as authApi from "@/lib/api/auth";

const verifiedUser: User = {
  id: 1,
  username: "alex",
  email: "alex@example.com",
  email_verified_at: "2026-04-01T00:00:00.000Z",
  bio: null,
  created_at: "2026-04-01T00:00:00.000Z",
  email_otp_enabled: false,
  two_factor_confirmed: false,
};

const unverifiedUser: User = {
  ...verifiedUser,
  email_verified_at: null,
};

function wrapper({ children }: { children: ReactNode }) {
  return <AuthProvider>{children}</AuthProvider>;
}

function Probe() {
  const { user, loading } = useAuth();
  return (
    <div>
      <span data-testid="loading">{loading ? "loading" : "ready"}</span>
      <span data-testid="user">{user ? user.username : "anon"}</span>
      <span data-testid="verified">
        {user?.email_verified_at ? "verified" : "unverified"}
      </span>
    </div>
  );
}

describe("AuthContext", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("restores the session on mount when /auth/user returns 200", async () => {
    vi.mocked(authApi.getAuthUser).mockResolvedValue({
      data: { data: verifiedUser },
    } as Awaited<ReturnType<typeof authApi.getAuthUser>>);

    render(
      <AuthProvider>
        <Probe />
      </AuthProvider>
    );

    // Initial mount: loading flag is true.
    expect(screen.getByTestId("loading").textContent).toBe("loading");

    await waitFor(() => {
      expect(screen.getByTestId("loading").textContent).toBe("ready");
    });
    expect(screen.getByTestId("user").textContent).toBe("alex");
    expect(screen.getByTestId("verified").textContent).toBe("verified");
    expect(authApi.getAuthUser).toHaveBeenCalledTimes(1);
  });

  it("sets user to null when /auth/user returns 401", async () => {
    vi.mocked(authApi.getAuthUser).mockRejectedValue({
      response: { status: 401, data: {} },
    });

    render(
      <AuthProvider>
        <Probe />
      </AuthProvider>
    );

    await waitFor(() => {
      expect(screen.getByTestId("loading").textContent).toBe("ready");
    });
    expect(screen.getByTestId("user").textContent).toBe("anon");
  });

  it("login fetches CSRF, posts credentials, and stores the user", async () => {
    vi.mocked(authApi.getAuthUser).mockRejectedValue({
      response: { status: 401 },
    });
    vi.mocked(authApi.getCsrfCookie).mockResolvedValue(
      {} as Awaited<ReturnType<typeof authApi.getCsrfCookie>>
    );
    vi.mocked(authApi.login).mockResolvedValue({
      data: { data: verifiedUser },
    } as Awaited<ReturnType<typeof authApi.login>>);

    const { result } = renderHook(() => useAuth(), { wrapper });
    await waitFor(() => expect(result.current?.loading).toBe(false));

    await act(async () => {
      await result.current!.login("alex@example.com", "password123");
    });

    expect(authApi.getCsrfCookie).toHaveBeenCalledTimes(1);
    // Order matters: CSRF must be requested BEFORE the login POST.
    const csrfOrder = vi.mocked(authApi.getCsrfCookie).mock.invocationCallOrder[0];
    const loginOrder = vi.mocked(authApi.login).mock.invocationCallOrder[0];
    expect(csrfOrder).toBeLessThan(loginOrder);

    expect(authApi.login).toHaveBeenCalledWith({
      email: "alex@example.com",
      password: "password123",
    });
    expect(result.current!.user?.username).toBe("alex");
  });

  it("register passes username + password_confirmation and stores the user", async () => {
    vi.mocked(authApi.getAuthUser).mockRejectedValue({
      response: { status: 401 },
    });
    vi.mocked(authApi.getCsrfCookie).mockResolvedValue(
      {} as Awaited<ReturnType<typeof authApi.getCsrfCookie>>
    );
    vi.mocked(authApi.register).mockResolvedValue({
      data: { data: unverifiedUser },
    } as Awaited<ReturnType<typeof authApi.register>>);

    const { result } = renderHook(() => useAuth(), { wrapper });
    await waitFor(() => expect(result.current?.loading).toBe(false));

    await act(async () => {
      await result.current!.register(
        "alex",
        "alex@example.com",
        "password123",
        "password123",
        true
      );
    });

    expect(authApi.register).toHaveBeenCalledWith({
      username: "alex",
      email: "alex@example.com",
      password: "password123",
      password_confirmation: "password123",
      terms_accepted: true,
    });
    expect(result.current!.user?.email_verified_at).toBeNull();
  });

  it("logout clears the user even if the API call rejects", async () => {
    vi.mocked(authApi.getAuthUser).mockResolvedValue({
      data: { data: verifiedUser },
    } as Awaited<ReturnType<typeof authApi.getAuthUser>>);
    vi.mocked(authApi.logout).mockRejectedValue(new Error("network down"));

    const { result } = renderHook(() => useAuth(), { wrapper });
    await waitFor(() => expect(result.current?.user?.username).toBe("alex"));

    await act(async () => {
      await result.current!.logout();
    });

    expect(result.current!.user).toBeNull();
  });

  it("clears the user when the auth:unauthorized event fires", async () => {
    vi.mocked(authApi.getAuthUser).mockResolvedValue({
      data: { data: verifiedUser },
    } as Awaited<ReturnType<typeof authApi.getAuthUser>>);

    const { result } = renderHook(() => useAuth(), { wrapper });
    await waitFor(() => expect(result.current?.user?.username).toBe("alex"));

    await act(async () => {
      window.dispatchEvent(new CustomEvent(AUTH_UNAUTHORIZED_EVENT));
    });

    expect(result.current!.user).toBeNull();
  });

  it("useAuth throws when used outside the provider", () => {
    // The error message helps developers find the missing provider quickly.
    function Bare() {
      useAuth();
      return null;
    }
    // React surfaces the error via console.error during render — silence it.
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(() => render(<Bare />)).toThrow(/AuthProvider/);
    errSpy.mockRestore();
  });
});
