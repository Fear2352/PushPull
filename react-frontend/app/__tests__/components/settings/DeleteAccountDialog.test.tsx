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
}));

import { DeleteAccountDialog } from "@/components/settings/DeleteAccountDialog";
import * as authApi from "@/lib/api/auth";

function harness(client: QueryClient) {
  return function Wrapper({ children }: { children: React.ReactNode }) {
    return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  };
}

describe("DeleteAccountDialog", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });
  afterEach(() => {
    cleanup();
    document.body.style.overflow = "";
  });

  it("disables submit until BOTH password + typed-string match", () => {
    const client = new QueryClient({
      defaultOptions: { mutations: { retry: false } },
    });
    render(
      <DeleteAccountDialog
        username="alice"
        onClose={vi.fn()}
        onSent={vi.fn()}
      />,
      { wrapper: harness(client) }
    );

    const button = screen.getByRole("button", {
      name: /send confirmation email/i,
    });
    expect(button).toBeDisabled();

    // Password only — still disabled (typed string not yet matched).
    fireEvent.change(screen.getByLabelText(/current password/i), {
      target: { value: "correct-password" },
    });
    expect(button).toBeDisabled();

    // Wrong typed string — still disabled.
    fireEvent.change(
      screen.getByLabelText(/type.*delete alice.*to confirm/i),
      { target: { value: "DELETE alice" } }
    );
    expect(button).toBeDisabled();

    // Exact lowercase match — enabled.
    fireEvent.change(
      screen.getByLabelText(/type.*delete alice.*to confirm/i),
      { target: { value: "delete alice" } }
    );
    expect(button).not.toBeDisabled();
  });

  it("renders 422 password error inline under the password input", async () => {
    const client = new QueryClient({
      defaultOptions: { mutations: { retry: false } },
    });
    const apiError = Object.assign(new Error("Validation"), {
      isAxiosError: true,
      response: {
        status: 422,
        data: {
          errors: {
            password: ["The password is incorrect."],
          },
        },
      },
    });
    vi.mocked(authApi.requestAccountDeletion).mockRejectedValue(apiError);

    render(
      <DeleteAccountDialog
        username="alice"
        onClose={vi.fn()}
        onSent={vi.fn()}
      />,
      { wrapper: harness(client) }
    );

    fireEvent.change(screen.getByLabelText(/current password/i), {
      target: { value: "wrong-password" },
    });
    fireEvent.change(
      screen.getByLabelText(/type.*delete alice.*to confirm/i),
      { target: { value: "delete alice" } }
    );
    fireEvent.click(
      screen.getByRole("button", { name: /send confirmation email/i })
    );

    await waitFor(() => {
      expect(
        screen.getByText(/the password is incorrect/i)
      ).toBeInTheDocument();
    });
  });

  it("calls onSent on a successful 204 response", async () => {
    const client = new QueryClient({
      defaultOptions: { mutations: { retry: false } },
    });
    vi.mocked(authApi.requestAccountDeletion).mockResolvedValue({} as never);
    const onSent = vi.fn();

    render(
      <DeleteAccountDialog
        username="alice"
        onClose={vi.fn()}
        onSent={onSent}
      />,
      { wrapper: harness(client) }
    );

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
      expect(onSent).toHaveBeenCalled();
    });
    expect(authApi.requestAccountDeletion).toHaveBeenCalledWith({
      password: "correct-password",
      confirmation: "delete alice",
    });
  });

  it("closes on Escape", () => {
    const client = new QueryClient({
      defaultOptions: { mutations: { retry: false } },
    });
    const onClose = vi.fn();
    render(
      <DeleteAccountDialog
        username="alice"
        onClose={onClose}
        onSent={vi.fn()}
      />,
      { wrapper: harness(client) }
    );

    fireEvent.keyDown(document, { key: "Escape" });
    expect(onClose).toHaveBeenCalled();
  });
});
