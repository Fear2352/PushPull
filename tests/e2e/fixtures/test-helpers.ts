import type { Page, Response } from "@playwright/test";
import { expect } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";

/**
 * Shared Playwright helpers for the Push-Pull E2E suite.
 *
 * Every spec imports from here rather than re-implementing login /
 * error monitoring / accessibility scans inline. Keeping the helpers
 * centralised is what lets the spec files read like behaviour
 * descriptions instead of plumbing.
 *
 * **Auth setup drives the API layer from inside the browser context.**
 * Playwright's own `APIRequestContext` runs on Node DNS which does not
 * honour the browser's `--host-resolver-rules` flag, so API calls route
 * via `page.evaluate(() => fetch(...))` using the browser's CORS +
 * cookie stack. Hydration failure-path tests (wrong password, non-
 * existent email) drive the UI directly; these helpers exist for fast
 * deterministic setup in downstream specs (Phase 6+).
 */

export const QA_USER = {
  email: "qa@pushpull.local",
  password: process.env.QA_USER_PASSWORD ?? "password",
  username: "qa-user",
} as const;

const API_BASE = "https://api.push-pull.dev";
const ORIGIN = "https://push-pull.dev";

/**
 * Authenticate the current browser context as the seeded QA user by
 * driving the Sanctum cookie dance with in-browser `fetch`.
 *
 * Sequence:
 *   1. `GET /sanctum/csrf-cookie` → sets `XSRF-TOKEN` + session cookies
 *   2. extract `XSRF-TOKEN` from `document.cookie`
 *   3. `POST /auth/login` with `X-XSRF-TOKEN` header + `credentials:"include"`
 *
 * After this returns, the page context holds a full Sanctum session
 * and any subsequent `page.goto` sends the session cookies, so
 * authenticated routes can be reached directly.
 */
export async function apiLoginAsQaUser(page: Page): Promise<void> {
  if (!page.url().startsWith(ORIGIN)) {
    await page.goto("/login");
  }

  const result = await page.evaluate(
    async ({ apiBase, creds }) => {
      const csrfResp = await fetch(`${apiBase}/sanctum/csrf-cookie`, {
        credentials: "include",
      });
      if (csrfResp.status !== 204 && csrfResp.status !== 200) {
        return { stage: "csrf", status: csrfResp.status, body: "" };
      }

      const match = document.cookie
        .split("; ")
        .find((c) => c.startsWith("XSRF-TOKEN="));
      if (!match) return { stage: "xsrf-cookie", status: 0, body: "missing" };
      const xsrfToken = decodeURIComponent(match.split("=", 2)[1] ?? "");

      const loginResp = await fetch(`${apiBase}/auth/login`, {
        method: "POST",
        credentials: "include",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
          "X-XSRF-TOKEN": xsrfToken,
        },
        body: JSON.stringify(creds),
      });
      const text = await loginResp.text();
      return { stage: "login", status: loginResp.status, body: text.slice(0, 200) };
    },
    {
      apiBase: API_BASE,
      creds: { email: QA_USER.email, password: QA_USER.password },
    },
  );

  expect(
    result.stage === "login" && result.status === 200,
    `apiLoginAsQaUser failed at ${result.stage}: status=${result.status} body=${result.body}`,
  ).toBe(true);
}

/**
 * Hit `POST /auth/logout` from the browser context. The axios
 * interceptor in the real app re-fetches CSRF before logout; mirroring
 * that avoids 419 on second-run contexts.
 */
export async function apiLogout(page: Page): Promise<number> {
  return page.evaluate(async ({ apiBase }) => {
    await fetch(`${apiBase}/sanctum/csrf-cookie`, { credentials: "include" });
    const match = document.cookie
      .split("; ")
      .find((c) => c.startsWith("XSRF-TOKEN="));
    const xsrfToken = match ? decodeURIComponent(match.split("=", 2)[1] ?? "") : "";
    const resp = await fetch(`${apiBase}/auth/logout`, {
      method: "POST",
      credentials: "include",
      headers: {
        Accept: "application/json",
        "X-XSRF-TOKEN": xsrfToken,
      },
    });
    return resp.status;
  }, { apiBase: API_BASE });
}

/**
 * POST /auth/login with arbitrary credentials. Returns `{status,
 * message}`. Used by failure-path tests and the rate-limit test.
 */
export async function apiLoginAttempt(
  page: Page,
  creds: { email: string; password: string },
): Promise<{ status: number; message: string }> {
  if (!page.url().startsWith(ORIGIN)) {
    await page.goto("/login");
  }
  return page.evaluate(
    async ({ apiBase, creds }) => {
      await fetch(`${apiBase}/sanctum/csrf-cookie`, { credentials: "include" });
      const match = document.cookie
        .split("; ")
        .find((c) => c.startsWith("XSRF-TOKEN="));
      const xsrfToken = match
        ? decodeURIComponent(match.split("=", 2)[1] ?? "")
        : "";
      const resp = await fetch(`${apiBase}/auth/login`, {
        method: "POST",
        credentials: "include",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
          "X-XSRF-TOKEN": xsrfToken,
        },
        body: JSON.stringify(creds),
      });
      let message = "";
      try {
        const json = (await resp.clone().json()) as { message?: unknown };
        message = typeof json?.message === "string" ? json.message : "";
      } catch {
        message = "";
      }
      return { status: resp.status, message };
    },
    { apiBase: API_BASE, creds },
  );
}

/**
 * POST /auth/register with unique credentials. Returns `{status,
 * message}`. Used by the register happy-path test.
 */
export async function apiRegister(
  page: Page,
  payload: {
    username: string;
    email: string;
    password: string;
    password_confirmation: string;
    // UI Polish Phase 4.2 (2026-04-19) — required by the backend's
    // `accepted` rule. Callers that want to test the validation
    // failure path pass `false` or omit it.
    terms_accepted?: boolean;
  },
): Promise<{ status: number; message: string }> {
  if (!page.url().startsWith(ORIGIN)) {
    await page.goto("/register");
  }
  return page.evaluate(
    async ({ apiBase, payload }) => {
      await fetch(`${apiBase}/sanctum/csrf-cookie`, { credentials: "include" });
      const match = document.cookie
        .split("; ")
        .find((c) => c.startsWith("XSRF-TOKEN="));
      const xsrfToken = match
        ? decodeURIComponent(match.split("=", 2)[1] ?? "")
        : "";
      const resp = await fetch(`${apiBase}/auth/register`, {
        method: "POST",
        credentials: "include",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
          "X-XSRF-TOKEN": xsrfToken,
        },
        body: JSON.stringify(payload),
      });
      let message = "";
      try {
        const json = (await resp.clone().json()) as { message?: unknown };
        message = typeof json?.message === "string" ? json.message : "";
      } catch {
        message = "";
      }
      return { status: resp.status, message };
    },
    { apiBase: API_BASE, payload },
  );
}

/**
 * Attach a `page.on('console')` listener that records `console.error`
 * messages and a `page.on('pageerror')` listener for uncaught JS
 * errors. Returns an assertion closure — call it in `afterEach` (or
 * after the action under test) to fail the test if any errors fired.
 */
export function watchConsoleErrors(
  page: Page,
  ignorePatterns: RegExp[] = [],
): () => void {
  const errors: string[] = [];
  const isIgnored = (text: string) => ignorePatterns.some((p) => p.test(text));

  const onConsole = (msg: import("@playwright/test").ConsoleMessage) => {
    if (msg.type() === "error" && !isIgnored(msg.text())) {
      errors.push(`[console.error] ${msg.text()}`);
    }
  };
  const onPageError = (err: Error) => {
    if (!isIgnored(err.message)) {
      errors.push(`[pageerror] ${err.message}`);
    }
  };

  page.on("console", onConsole);
  page.on("pageerror", onPageError);

  return () => {
    page.off("console", onConsole);
    page.off("pageerror", onPageError);
    expect(errors, `Unexpected console/page errors:\n${errors.join("\n")}`).toEqual([]);
  };
}

/**
 * Attach a `page.on('response')` listener that fails the test on any
 * 5xx response. 4xx responses are recorded but do not fail — many are
 * expected (401 on wrong password, 404 on missing slug, 422 on
 * validation). Returns an assertion closure.
 */
export function watchServerErrors(
  page: Page,
  ignorePatterns: RegExp[] = [],
): () => void {
  const serverErrors: string[] = [];
  const isIgnored = (url: string) => ignorePatterns.some((p) => p.test(url));

  const onResponse = (res: Response) => {
    if (res.status() >= 500 && !isIgnored(res.url())) {
      serverErrors.push(`[${res.status()}] ${res.request().method()} ${res.url()}`);
    }
  };

  page.on("response", onResponse);

  return () => {
    page.off("response", onResponse);
    expect(
      serverErrors,
      `Unexpected 5xx responses:\n${serverErrors.join("\n")}`,
    ).toEqual([]);
  };
}

/**
 * Run axe-core against the current page. Fails on any `critical` or
 * `serious` violation; `moderate`/`minor` are logged but non-blocking.
 */
export async function runAccessibilityScan(
  page: Page,
  options: { excludeSelectors?: string[]; disableRules?: string[] } = {},
): Promise<void> {
  let builder = new AxeBuilder({ page }).withTags([
    "wcag2a",
    "wcag2aa",
    "wcag21a",
    "wcag21aa",
  ]);

  for (const selector of options.excludeSelectors ?? []) {
    builder = builder.exclude(selector);
  }
  if (options.disableRules?.length) {
    builder = builder.disableRules(options.disableRules);
  }

  const results = await builder.analyze();

  const blocking = results.violations.filter(
    (v) => v.impact === "critical" || v.impact === "serious",
  );
  const warnings = results.violations.filter(
    (v) => v.impact === "moderate" || v.impact === "minor",
  );

  if (warnings.length > 0) {
    for (const w of warnings) {
      console.warn(
        `[a11y ${w.impact}] ${w.id}: ${w.help} (${w.nodes.length} node(s))`,
      );
    }
  }

  expect(
    blocking,
    `Accessibility violations (critical/serious):\n${blocking
      .map((v) => `  - ${v.id}: ${v.help}`)
      .join("\n")}`,
  ).toEqual([]);
}

/** Unique-per-run email for tests that create fresh users. */
export function uniqueRegisterEmail(prefix = "e2e-register"): string {
  const ts = Date.now().toString(36);
  const rand = Math.random().toString(36).slice(2, 6);
  return `${prefix}-${ts}-${rand}@pushpull.test`;
}

export function uniqueUsername(prefix = "e2e_user"): string {
  const ts = Date.now().toString(36);
  const rand = Math.random().toString(36).slice(2, 5);
  return `${prefix}_${ts}_${rand}`;
}
