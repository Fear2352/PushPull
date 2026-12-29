#!/usr/bin/env node
// Lighthouse auth helper — issues the Sanctum CSRF dance + login and
// prints a space-separated `Cookie: name=value; ...` string to stdout.
//
// `make lighthouse-authed` captures stdout and passes the result to
// Lighthouse as `--extra-headers='{"Cookie":"..."}'`, so Lighthouse
// can audit authed pages (/dashboard, /log, /stats, /library) under a
// real QA-user session. Runs on Node's built-in `fetch` (Node 18+);
// no puppeteer, no axios, no external deps — the whole script is a
// direct port of the login block in
// `react-frontend/app/scripts/captureFixtures.ts`.
//
// Usage:
//   node tests/lighthouse/lighthouse-auth.mjs
//   # stdout → "XSRF-TOKEN=...; pushpull-session=..."
//
// Env vars:
//   LIGHTHOUSE_AUTH_API_URL       (default https://api.push-pull.dev)
//   LIGHTHOUSE_AUTH_FRONTEND_URL  (default https://push-pull.dev)
//   QA_USER_EMAIL                 (default qa@pushpull.local)
//   QA_USER_PASSWORD              (default "password")
//
// Exit codes:
//   0 — login succeeded; Cookie header printed to stdout.
//   1 — CSRF or login failed; diagnostic written to stderr.
//
// Reaudit Testing Infra Phase 15.1 (RT-10).

const API_URL = process.env.LIGHTHOUSE_AUTH_API_URL ?? "https://api.push-pull.dev";
const FRONTEND_URL = process.env.LIGHTHOUSE_AUTH_FRONTEND_URL ?? "https://push-pull.dev";
const EMAIL = process.env.QA_USER_EMAIL ?? "qa@pushpull.local";
const PASSWORD = process.env.QA_USER_PASSWORD ?? "password";

// Dev mkcert leaf isn't in Node's bundled CA list; mirror the
// `--ignore-certificate-errors` Chrome flag used elsewhere.
process.env.NODE_TLS_REJECT_UNAUTHORIZED = "0";

const cookies = new Map();

function absorbSetCookie(response) {
  // Node 18+ fetch exposes multi-value Set-Cookie via getSetCookie().
  const list =
    typeof response.headers.getSetCookie === "function"
      ? response.headers.getSetCookie()
      : [];
  for (const raw of list) {
    const [pair] = raw.split(";");
    const eq = pair.indexOf("=");
    if (eq === -1) continue;
    cookies.set(pair.slice(0, eq).trim(), pair.slice(eq + 1).trim());
  }
}

function cookieHeader() {
  return Array.from(cookies.entries())
    .map(([k, v]) => `${k}=${v}`)
    .join("; ");
}

function fail(stage, status, body) {
  const snippet = typeof body === "string" ? body.slice(0, 400) : "";
  console.error(
    `[lighthouse-auth] login failed at ${stage}: status=${status}${snippet ? `\n${snippet}` : ""}`,
  );
  process.exit(1);
}

async function main() {
  const baseHeaders = {
    Accept: "application/json",
    Origin: FRONTEND_URL,
    Referer: `${FRONTEND_URL}/`,
  };

  // 1. CSRF cookie — sets XSRF-TOKEN + the session cookie.
  let csrfResp;
  try {
    csrfResp = await fetch(`${API_URL}/sanctum/csrf-cookie`, {
      method: "GET",
      headers: baseHeaders,
    });
  } catch (err) {
    fail("csrf-request", 0, err?.message ?? String(err));
    return;
  }
  if (csrfResp.status !== 204 && csrfResp.status !== 200) {
    fail("csrf-status", csrfResp.status, await csrfResp.text());
  }
  absorbSetCookie(csrfResp);

  const xsrf = cookies.get("XSRF-TOKEN");
  if (!xsrf) {
    fail("xsrf-cookie-missing", csrfResp.status, "XSRF-TOKEN cookie not set by /sanctum/csrf-cookie");
  }

  // 2. Login — POST credentials with the decoded XSRF header.
  let loginResp;
  try {
    loginResp = await fetch(`${API_URL}/auth/login`, {
      method: "POST",
      headers: {
        ...baseHeaders,
        "Content-Type": "application/json",
        "X-XSRF-TOKEN": decodeURIComponent(xsrf),
        Cookie: cookieHeader(),
      },
      body: JSON.stringify({ email: EMAIL, password: PASSWORD }),
    });
  } catch (err) {
    fail("login-request", 0, err?.message ?? String(err));
    return;
  }
  if (loginResp.status !== 200) {
    fail("login-status", loginResp.status, await loginResp.text());
  }
  absorbSetCookie(loginResp);

  // 3. Emit the Cookie header string on stdout. The Makefile target
  //    captures it via `$(shell ...)` and passes it to Lighthouse.
  const header = cookieHeader();
  if (!header) {
    fail("cookie-assembly", 0, "no cookies accumulated after login");
  }
  process.stdout.write(header);
}

main().catch((err) => {
  console.error(`[lighthouse-auth] unexpected error: ${err?.stack ?? err}`);
  process.exit(1);
});
