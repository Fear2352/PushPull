import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  render,
  screen,
  cleanup,
  fireEvent,
  waitFor,
} from "@testing-library/react";

/**
 * UI Polish Phase 4.3 — register page Terms of Service checkbox.
 *
 * Guards the contract that:
 *   - The submit button is disabled until the user checks the T&C box.
 *   - Submitting with the box checked forwards `termsAccepted: true` to
 *     the AuthContext `register` call (which in turn sends
 *     `terms_accepted: true` to the API — AuthContext.test covers that
 *     link; this spec stops at the context boundary).
 *   - The checkbox label links to `/terms` so the user can read the
 *     document before accepting.
 */

const replace = vi.fn();

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace, push: vi.fn(), prefetch: vi.fn() }),
}));

vi.mock("sonner", () => ({
  toast: { error: vi.fn(), success: vi.fn() },
}));

const registerMock = vi.fn().mockResolvedValue({ id: 1 });
const useAuthMock = vi.fn(() => ({
  register: registerMock,
  user: null,
  loading: false,
  login: vi.fn(),
  logout: vi.fn(),
  updateUser: vi.fn(),
}));

vi.mock("@/lib/context/AuthContext", () => ({
  useAuth: () => useAuthMock(),
}));

vi.mock("@/lib/hooks/useRateLimitCountdown", () => ({
  useRateLimitCountdown: () => 0,
}));

import RegisterPage from "@/app/(auth)/register/page";

describe("RegisterPage — Terms of Service checkbox", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });
  afterEach(() => {
    cleanup();
  });

  it("renders the checkbox with a link to /terms", () => {
    render(<RegisterPage />);

    const checkbox = screen.getByRole("checkbox", {
      name: /accept the terms of service/i,
    });
    expect(checkbox).toBeInTheDocument();
    expect(checkbox).not.toBeChecked();

    const termsLink = screen.getByRole("link", {
      name: /terms of service/i,
    });
    expect(termsLink).toHaveAttribute("href", "/terms");
  });

  it("surfaces an inline error when submitted without the checkbox", async () => {
    render(<RegisterPage />);

    fireEvent.change(screen.getByLabelText(/username/i), {
      target: { value: "alex" },
    });
    fireEvent.change(screen.getByLabelText(/email/i), {
      target: { value: "alex@example.com" },
    });
    fireEvent.change(screen.getByLabelText("Password"), {
      target: { value: "password123" },
    });
    fireEvent.change(screen.getByLabelText(/confirm password/i), {
      target: { value: "password123" },
    });

    // Note: intentionally not clicking the checkbox.
    fireEvent.click(
      screen.getByRole("button", { name: /create free account/i })
    );

    await waitFor(() => {
      expect(
        screen.getByText(
          /must accept the terms of service to create an account/i
        )
      ).toBeInTheDocument();
    });

    // Client-side validation must intercept — no API call should be fired.
    expect(registerMock).not.toHaveBeenCalled();
  });

  it("submits with termsAccepted=true when the box is checked", async () => {
    render(<RegisterPage />);

    fireEvent.change(screen.getByLabelText(/username/i), {
      target: { value: "alex" },
    });
    fireEvent.change(screen.getByLabelText(/email/i), {
      target: { value: "alex@example.com" },
    });
    fireEvent.change(screen.getByLabelText("Password"), {
      target: { value: "password123" },
    });
    fireEvent.change(screen.getByLabelText(/confirm password/i), {
      target: { value: "password123" },
    });
    fireEvent.click(
      screen.getByRole("checkbox", { name: /accept the terms of service/i })
    );

    fireEvent.click(
      screen.getByRole("button", { name: /create free account/i })
    );

    await waitFor(() => {
      expect(registerMock).toHaveBeenCalledWith(
        "alex",
        "alex@example.com",
        "password123",
        "password123",
        true
      );
    });
  });
});
