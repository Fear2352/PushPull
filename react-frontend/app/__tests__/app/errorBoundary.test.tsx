import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";
import GlobalError from "@/app/error";
import AppError from "@/app/(app)/error";

describe("Error boundaries (Reaudit 1 M10)", () => {
  afterEach(() => cleanup());

  describe("GlobalError", () => {
    it("renders the branded headline and retry button", () => {
      const reset = vi.fn();
      render(<GlobalError error={new Error("boom")} reset={reset} />);
      expect(
        screen.getByRole("heading", { name: /something went wrong/i })
      ).toBeInTheDocument();
      const retry = screen.getByRole("button", { name: /try again/i });
      expect(retry).toBeInTheDocument();
      retry.click();
      expect(reset).toHaveBeenCalledTimes(1);
    });

    it("does not leak the error message to the UI", () => {
      render(
        <GlobalError
          error={new Error("super-secret-internal-detail")}
          reset={vi.fn()}
        />
      );
      expect(
        screen.queryByText(/super-secret-internal-detail/)
      ).not.toBeInTheDocument();
    });

    it("provides a link back to home", () => {
      render(<GlobalError error={new Error("boom")} reset={vi.fn()} />);
      const homeLink = screen.getByRole("link", { name: /back to home/i });
      expect(homeLink).toHaveAttribute("href", "/");
    });
  });

  describe("AppError", () => {
    it("renders the headline and retry button", () => {
      const reset = vi.fn();
      render(<AppError error={new Error("boom")} reset={reset} />);
      expect(
        screen.getByRole("heading", { name: /something went wrong/i })
      ).toBeInTheDocument();
      const retry = screen.getByRole("button", { name: /try again/i });
      retry.click();
      expect(reset).toHaveBeenCalledTimes(1);
    });

    it("provides a link back to the dashboard", () => {
      render(<AppError error={new Error("boom")} reset={vi.fn()} />);
      const link = screen.getByRole("link", { name: /back to dashboard/i });
      expect(link).toHaveAttribute("href", "/dashboard");
    });
  });
});
