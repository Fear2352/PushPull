import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, cleanup, waitFor, fireEvent } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

vi.mock("@/lib/api/auth", () => ({
  logoutOtherDevices: vi.fn(),
}));

vi.mock("sonner", () => ({
  toast: {
    success: vi.fn(),
    error: vi.fn(),
  },
}));

import { LogoutOthersDialog } from "@/components/settings/LogoutOthersDialog";
import * as authApi from "@/lib/api/auth";

function harness(client: QueryClient) {
  function Wrapper({ children }: { children: React.ReactNode }) {
    return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  }
  return Wrapper;
}

describe("LogoutOthersDialog", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });
  afterEach(() => {
    cleanup();
    document.body.style.overflow = "";
  });

  it("renders the dialog with password field and Sign out button", () => {
    const client = new QueryClient({
      defaultOptions: { mutations: { retry: false } },
    });
    render(<LogoutOthersDialog onClose={() => {}} />, { wrapper: harness(client) });

    expect(
      screen.getByRole("alertdialog", { name: /logout from all devices/i })
    ).toBeInTheDocument();
    expect(screen.getByLabelText(/password/i)).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /sign out everywhere/i })
    ).toBeInTheDocument();
  });

  it("blocks empty password submission with inline error", async () => {
    const client = new QueryClient({
      defaultOptions: { mutations: { retry: false } },
    });
    render(<LogoutOthersDialog onClose={() => {}} />, { wrapper: harness(client) });

    fireEvent.click(screen.getByRole("button", { name: /sign out everywhere/i }));

    await waitFor(() => {
      expect(screen.getByText(/password is required/i)).toBeInTheDocument();
    });
    expect(authApi.logoutOtherDevices).not.toHaveBeenCalled();
  });

  it("calls API and closes on success", async () => {
    const client = new QueryClient({
      defaultOptions: { mutations: { retry: false } },
    });
    vi.mocked(authApi.logoutOtherDevices).mockResolvedValue({} as never);
    const onClose = vi.fn();

    render(<LogoutOthersDialog onClose={onClose} />, { wrapper: harness(client) });

    fireEvent.change(screen.getByLabelText(/password/i), {
      target: { value: "secretpw" },
    });
    fireEvent.click(screen.getByRole("button", { name: /sign out everywhere/i }));

    await waitFor(() => {
      expect(authApi.logoutOtherDevices).toHaveBeenCalledWith({ password: "secretpw" });
      expect(onClose).toHaveBeenCalled();
    });
  });

  it("renders inline error on 422 response", async () => {
    const client = new QueryClient({
      defaultOptions: { mutations: { retry: false } },
    });
    const apiError = Object.assign(new Error("Wrong password"), {
      isAxiosError: true,
      response: {
        status: 422,
        data: { message: "The provided password is incorrect." },
      },
    });
    vi.mocked(authApi.logoutOtherDevices).mockRejectedValue(apiError);

    render(<LogoutOthersDialog onClose={vi.fn()} />, { wrapper: harness(client) });

    fireEvent.change(screen.getByLabelText(/password/i), {
      target: { value: "wrong" },
    });
    fireEvent.click(screen.getByRole("button", { name: /sign out everywhere/i }));

    await waitFor(() => {
      expect(
        screen.getByText(/the provided password is incorrect/i)
      ).toBeInTheDocument();
    });
  });

  it("closes on Escape", () => {
    const client = new QueryClient({
      defaultOptions: { mutations: { retry: false } },
    });
    const onClose = vi.fn();
    render(<LogoutOthersDialog onClose={onClose} />, { wrapper: harness(client) });

    fireEvent.keyDown(document, { key: "Escape" });
    expect(onClose).toHaveBeenCalled();
  });
});
