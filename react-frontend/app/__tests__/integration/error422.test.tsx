import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  render,
  screen,
  cleanup,
  waitFor,
  fireEvent,
} from "@testing-library/react";
import { AxiosError, AxiosHeaders, type InternalAxiosRequestConfig } from "axios";

const replace = vi.fn();
vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace, push: vi.fn(), back: vi.fn() }),
}));

vi.mock("sonner", () => ({
  toast: {
    error: vi.fn(),
    success: vi.fn(),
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
  verifyLoginOtp: vi.fn(),
  isLoginOtpRequired: () => false,
}));

import { toast } from "sonner";
import { AuthProvider } from "@/lib/context/AuthContext";
import * as authApi from "@/lib/api/auth";
import RegisterPage from "@/app/(auth)/register/page";

function make422(errors: Record<string, string[]>) {
  const config = { headers: new AxiosHeaders() } as InternalAxiosRequestConfig;
  return new AxiosError("Unprocessable Entity", "422", config, {}, {
    status: 422,
    statusText: "Unprocessable Entity",
    headers: {},
    config,
    data: {
      message: "The given data was invalid.",
      errors,
    },
  });
}

describe("422 error handling — inline field errors", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    replace.mockClear();
    // No active session — user lands on register page.
    vi.mocked(authApi.getAuthUser).mockRejectedValue({
      response: { status: 401, data: {} },
    });
    vi.mocked(authApi.getCsrfCookie).mockResolvedValue({} as never);
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("renders server-side 422 field errors inline below the correct fields", async () => {
    vi.mocked(authApi.register).mockRejectedValue(
      make422({
        username: ["The username has already been taken."],
        email: ["The email has already been taken."],
      })
    );

    render(
      <AuthProvider>
        <RegisterPage />
      </AuthProvider>
    );

    // Fill in all fields so client-side validation passes.
    fireEvent.change(screen.getByLabelText(/username/i), {
      target: { value: "existinguser" },
    });
    fireEvent.change(screen.getByLabelText(/^email/i), {
      target: { value: "taken@example.com" },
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

    // Submit the form.
    fireEvent.click(screen.getByRole("button", { name: /create free account/i }));

    // Wait for the API call to resolve.
    await waitFor(() => {
      expect(authApi.register).toHaveBeenCalled();
    });

    // Inline errors should appear below the correct fields.
    await waitFor(() => {
      expect(
        screen.getByText("The username has already been taken.")
      ).toBeInTheDocument();
    });
    expect(
      screen.getByText("The email has already been taken.")
    ).toBeInTheDocument();

    // The username input should have aria-invalid and aria-describedby.
    const usernameInput = screen.getByLabelText(/username/i);
    expect(usernameInput).toHaveAttribute("aria-invalid", "true");
    expect(usernameInput).toHaveAttribute("aria-describedby", "username-error");

    // The email input should have aria-invalid and aria-describedby.
    const emailInput = screen.getByLabelText(/^email/i);
    expect(emailInput).toHaveAttribute("aria-invalid", "true");
    expect(emailInput).toHaveAttribute("aria-describedby", "email-error");

    // Error should be rendered as a field error, NOT as a toast.
    expect(toast.error).not.toHaveBeenCalled();
  });

  it("renders client-side validation errors before hitting the API", async () => {
    render(
      <AuthProvider>
        <RegisterPage />
      </AuthProvider>
    );

    // Leave fields empty and submit.
    fireEvent.click(screen.getByRole("button", { name: /create free account/i }));

    await waitFor(() => {
      expect(screen.getByText("Username is required.")).toBeInTheDocument();
    });
    expect(screen.getByText("Email is required.")).toBeInTheDocument();

    // API should NOT have been called — client validation intercepted.
    expect(authApi.register).not.toHaveBeenCalled();
  });

  it("renders password mismatch as inline field error", async () => {
    render(
      <AuthProvider>
        <RegisterPage />
      </AuthProvider>
    );

    fireEvent.change(screen.getByLabelText(/username/i), {
      target: { value: "newuser" },
    });
    fireEvent.change(screen.getByLabelText(/^email/i), {
      target: { value: "new@example.com" },
    });
    fireEvent.change(screen.getByLabelText(/^password$/i), {
      target: { value: "password123" },
    });
    fireEvent.change(screen.getByLabelText(/confirm password/i), {
      target: { value: "differentpassword" },
    });

    fireEvent.click(screen.getByRole("button", { name: /create free account/i }));

    await waitFor(() => {
      expect(screen.getByText("Passwords do not match.")).toBeInTheDocument();
    });
    expect(authApi.register).not.toHaveBeenCalled();
  });
});
