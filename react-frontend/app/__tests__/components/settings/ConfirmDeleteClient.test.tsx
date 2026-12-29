import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

const locationAssignMock = vi.fn();

// Stub `window.location.assign` — the success handler hard-navigates
// to leave the `(app)` shell deterministically (avoids racing with
// `<RequireAuth>`).
Object.defineProperty(window, "location", {
  configurable: true,
  value: {
    ...window.location,
    assign: locationAssignMock,
  },
});

vi.mock("next/navigation", () => ({
  useSearchParams: () => ({
    get: (key: string) =>
      key === "token"
        ? "raw-token-from-email-link"
        : key === "email"
          ? "alice@example.com"
          : null,
  }),
}));

vi.mock("@/lib/api/auth", () => ({
  confirmAccountDeletion: vi.fn(),
}));

import { ConfirmDeleteClient } from "@/app/(app)/settings/account/confirm-delete/ConfirmDeleteClient";
import * as authApi from "@/lib/api/auth";

function harness(client: QueryClient) {
  return function Wrapper({ children }: { children: React.ReactNode }) {
    return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  };
}

describe("ConfirmDeleteClient", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });
  afterEach(() => {
    cleanup();
  });

  it("renders the confirm + cancel affordances", () => {
    const client = new QueryClient({
      defaultOptions: { mutations: { retry: false } },
    });
    render(<ConfirmDeleteClient />, { wrapper: harness(client) });

    expect(
      screen.getByRole("button", {
        name: /yes, delete my account permanently/i,
      })
    ).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: /cancel and keep my account/i })
    ).toBeInTheDocument();
  });

  it("posts the token + email and redirects to /?account-deleted=1 on success", async () => {
    const client = new QueryClient({
      defaultOptions: { mutations: { retry: false } },
    });
    vi.mocked(authApi.confirmAccountDeletion).mockResolvedValue({} as never);

    render(<ConfirmDeleteClient />, { wrapper: harness(client) });

    fireEvent.click(
      screen.getByRole("button", {
        name: /yes, delete my account permanently/i,
      })
    );

    await waitFor(() => {
      expect(authApi.confirmAccountDeletion).toHaveBeenCalledWith({
        token: "raw-token-from-email-link",
        email: "alice@example.com",
      });
    });

    await waitFor(() => {
      expect(locationAssignMock).toHaveBeenCalledWith("/?account-deleted=1");
    });
  });

  it("shows inline 422 error and keeps the user on-page", async () => {
    const client = new QueryClient({
      defaultOptions: { mutations: { retry: false } },
    });
    const apiError = Object.assign(new Error("Bad token"), {
      isAxiosError: true,
      response: {
        status: 422,
        data: {
          errors: {
            token: ["This link is invalid or has expired."],
          },
        },
      },
    });
    vi.mocked(authApi.confirmAccountDeletion).mockRejectedValue(apiError);

    render(<ConfirmDeleteClient />, { wrapper: harness(client) });

    fireEvent.click(
      screen.getByRole("button", {
        name: /yes, delete my account permanently/i,
      })
    );

    await waitFor(() => {
      expect(
        screen.getByText(/this link is invalid or has expired/i)
      ).toBeInTheDocument();
    });
    expect(locationAssignMock).not.toHaveBeenCalled();
  });
});
