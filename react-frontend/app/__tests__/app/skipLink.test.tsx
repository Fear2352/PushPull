import { describe, it, expect, afterEach, vi } from "vitest";
import { render, cleanup } from "@testing-library/react";

vi.mock("@/components/layout/MarketingNavbar", () => ({
  MarketingNavbar: () => <nav data-testid="mock-marketing-nav" />,
}));

vi.mock("@/components/layout/AppFooter", () => ({
  AppFooter: () => <footer data-testid="mock-footer" />,
}));

// `delete_account.md` Phase B.3 mounts a one-shot `<AccountDeletedToast />`
// inside the marketing layout. The component uses `useSearchParams` /
// `useRouter` which require a Next.js navigation context that this test
// doesn't set up — same rationale as the navbar/footer mocks above.
vi.mock("@/components/marketing/AccountDeletedToast", () => ({
  AccountDeletedToast: () => null,
}));

import MarketingLayout from "@/app/(marketing)/layout";
import AuthLayout from "@/app/(auth)/layout";

/**
 * Reaudit 1 M11 (WCAG 2.4.1 Bypass Blocks) — skip-link regression.
 *
 * The root `<body>` skip-link target points at `#main-content`, which
 * must exist on every nested layout so the link actually skips something.
 * We test the nested layouts directly because the RootLayout renders
 * `<html>` which does not mount cleanly inside React Testing Library
 * without extra container surgery — the presence of the skip link in
 * root layout is verified by build-time snapshot of `app/layout.tsx`.
 *
 * The `(app)` layout is server-side and wraps client auth logic; its
 * `<main id="main-content">` is verified by a separate render-smoke
 * test in the existing shell test suite (grep `app-shell-content`).
 */

describe("Skip-link targets on nested layouts", () => {
  afterEach(() => cleanup());

  it("MarketingLayout renders <main id='main-content' tabIndex=-1>", () => {
    render(<MarketingLayout>{<p>content</p>}</MarketingLayout>);
    const main = document.querySelector("main#main-content");
    expect(main).not.toBeNull();
    expect(main?.getAttribute("tabindex")).toBe("-1");
  });

  it("AuthLayout renders <main id='main-content' tabIndex=-1>", () => {
    render(<AuthLayout>{<p>content</p>}</AuthLayout>);
    const main = document.querySelector("main#main-content");
    expect(main).not.toBeNull();
    expect(main?.getAttribute("tabindex")).toBe("-1");
  });
});

describe("Skip-link markup in root layout source", () => {
  it("layout.tsx contains the .skip-link anchor and main-content href", async () => {
    // Simple source-level invariant: the skip-link wiring is easy to
    // remove by accident during layout refactors. Assert both ends are
    // present in the file contents.
    const fs = await import("node:fs");
    const path = await import("node:path");
    const contents = fs.readFileSync(
      path.resolve(__dirname, "../../app/layout.tsx"),
      "utf8"
    );
    expect(contents).toContain('href="#main-content"');
    expect(contents).toContain('className="skip-link"');
  });
});
