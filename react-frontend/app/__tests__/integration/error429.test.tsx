import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  render,
  screen,
  cleanup,
  waitFor,
  fireEvent,
} from "@testing-library/react";
import {
  QueryClient,
  QueryClientProvider,
  useQuery,
} from "@tanstack/react-query";
import { AxiosError, AxiosHeaders, type InternalAxiosRequestConfig } from "axios";

vi.mock("sonner", () => ({
  toast: {
    error: vi.fn(),
    loading: vi.fn(),
    dismiss: vi.fn(),
    success: vi.fn(),
  },
}));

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

import { toast } from "sonner";
import { getQueryClient } from "@/lib/queryClient";
import { AuthProvider } from "@/lib/context/AuthContext";
import * as authApi from "@/lib/api/auth";
import RegisterPage from "@/app/(auth)/register/page";

function make429(message = "Too Many Requests") {
  const config = { headers: new AxiosHeaders() } as InternalAxiosRequestConfig;
  return new AxiosError("Too Many Requests", "429", config, {}, {
    status: 429,
    statusText: "Too Many Requests",
    headers: {},
    config,
    data: { message },
  });
}

function QueryProbe({ fn }: { fn: () => Promise<unknown> }) {
  const q = useQuery({
    queryKey: ["test-429-query"],
    queryFn: fn,
    retry: false,
  });
  return <span data-testid="status">{q.status}</span>;
}

describe("429 error handling — rate limit toast", () => {
  let client: QueryClient;

  beforeEach(() => {
    vi.clearAllMocks();
    replace.mockClear();
    client = getQueryClient();
  });

  afterEach(() => {
    cleanup();
    client.clear();
    vi.restoreAllMocks();
  });

  it("query 429 triggers error toast with the API message", async () => {
    const fn = vi.fn().mockRejectedValue(make429("Too Many Requests"));

    render(
      <QueryClientProvider client={client}>
        <QueryProbe fn={fn} />
      </QueryClientProvider>
    );

    await waitFor(() => {
      expect(screen.getByTestId("status").textContent).toBe("error");
    });
    expect(toast.error).toHaveBeenCalledWith("Too Many Requests");
  });

  it("register page 429 shows a custom rate-limit toast", async () => {
    vi.mocked(authApi.getAuthUser).mockRejectedValue({
      response: { status: 401, data: {} },
    });
    vi.mocked(authApi.getCsrfCookie).mockResolvedValue({} as never);
    vi.mocked(authApi.register).mockRejectedValue(make429("Too many attempts, please slow down."));

    render(
      <AuthProvider>
        <RegisterPage />
      </AuthProvider>
    );

    // Fill valid fields.
    fireEvent.change(screen.getByLabelText(/username/i), {
      target: { value: "spammer" },
    });
    fireEvent.change(screen.getByLabelText(/^email/i), {
      target: { value: "spam@example.com" },
    });
    fireEvent.change(screen.getByLabelText(/^password$/i), {
      target: { value: "password123" },
    });
    fireEvent.change(screen.getByLabelText(/confirm password/i), {
      target: { value: "password123" },
    });
    // UI Polish Phase 4.3 — required T&C checkbox gates the API call.
    fireEvent.click(
      screen.getByRole("checkbox", { name: /accept the terms of service/i })
    );

    fireEvent.click(
      screen.getByRole("button", { name: /create free account/i })
    );

    await waitFor(() => {
      expect(authApi.register).toHaveBeenCalled();
    });
    await waitFor(() => {
      expect(toast.error).toHaveBeenCalledWith(
        "Too many attempts, please slow down."
      );
    });
    // Should NOT render inline field errors — 429 is a toast, not a field issue.
    expect(screen.queryByText(/is required/i)).not.toBeInTheDocument();
  });
});
