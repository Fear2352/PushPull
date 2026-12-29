import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

vi.mock("@/lib/api/auth", () => ({
  requestAccountDeletion: vi.fn(),
  fetchProfileExport: vi.fn(),
}));

vi.mock("@/lib/context/AuthContext", () => ({
  useAuth: () => ({
    user: { username: "alice", email: "alice@example.com" },
  }),
}));

vi.mock("sonner", () => ({
  toast: {
    success: vi.fn(),
    error: vi.fn(),
  },
}));

import { DangerZone } from "@/components/settings/DangerZone";
import * as authApi from "@/lib/api/auth";

// Stub `URL.createObjectURL` + revokeObjectURL — jsdom doesn't ship them.
beforeEach(() => {
  Object.assign(URL, {
    createObjectURL: vi.fn(() => "blob:fake-url"),
    revokeObjectURL: vi.fn(),
  });
});

function harness(client: QueryClient) {
  return function Wrapper({ children }: { children: React.ReactNode }) {
    return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  };
}

describe("DangerZone", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });
  afterEach(() => {
    cleanup();
    document.body.style.overflow = "";
  });

  it("renders the heading + download + delete affordances", () => {
    const client = new QueryClient({
      defaultOptions: { mutations: { retry: false } },
    });
    render(<DangerZone />, { wrapper: harness(client) });

    expect(screen.getByRole("heading", { name: /danger zone/i })).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /download my data/i })
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /^delete my account$/i })
    ).toBeInTheDocument();
  });

  it("triggers /user/me/export download on the download button click", async () => {
    const client = new QueryClient({
      defaultOptions: { mutations: { retry: false } },
    });
    const fakeBlob = new Blob(['{"export_version":"1"}'], {
      type: "application/json",
    });
    vi.mocked(authApi.fetchProfileExport).mockResolvedValue({
      data: fakeBlob,
      headers: {
        "content-disposition":
          'attachment; filename="pushpull-export-alice-2026-04-25.json"',
      },
    } as never);

    render(<DangerZone />, { wrapper: harness(client) });

    fireEvent.click(screen.getByRole("button", { name: /download my data/i }));

    await waitFor(() => {
      expect(authApi.fetchProfileExport).toHaveBeenCalled();
    });
    expect(URL.createObjectURL).toHaveBeenCalledWith(fakeBlob);
  });

  it("opens the DeleteAccountDialog on click", () => {
    const client = new QueryClient({
      defaultOptions: { mutations: { retry: false } },
    });
    render(<DangerZone />, { wrapper: harness(client) });

    fireEvent.click(screen.getByRole("button", { name: /delete my account/i }));

    expect(
      screen.getByRole("alertdialog", { name: /delete your account\?/i })
    ).toBeInTheDocument();
  });

  it("swaps to 'Check your email' banner after a successful request", async () => {
    const client = new QueryClient({
      defaultOptions: { mutations: { retry: false } },
    });
    vi.mocked(authApi.requestAccountDeletion).mockResolvedValue({} as never);

    render(<DangerZone />, { wrapper: harness(client) });

    fireEvent.click(screen.getByRole("button", { name: /delete my account/i }));

    fireEvent.change(screen.getByLabelText(/current password/i), {
      target: { value: "correct-password" },
    });
    fireEvent.change(
      screen.getByLabelText(/type.*delete alice.*to confirm/i),
      { target: { value: "delete alice" } }
    );

    fireEvent.click(
      screen.getByRole("button", { name: /send confirmation email/i })
    );

    await waitFor(() => {
      expect(authApi.requestAccountDeletion).toHaveBeenCalledWith({
        password: "correct-password",
        confirmation: "delete alice",
      });
    });

    await waitFor(() => {
      expect(screen.getByText(/check your email/i)).toBeInTheDocument();
    });
    // The delete row is replaced by the banner — the button is gone.
    expect(
      screen.queryByRole("button", { name: /delete my account/i })
    ).not.toBeInTheDocument();
    // Email is shown in the banner.
    expect(screen.getByText(/alice@example.com/)).toBeInTheDocument();
  });

});
