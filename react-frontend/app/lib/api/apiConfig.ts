import axios, { type AxiosError } from "axios";
import { ZodError, type ZodType } from "zod";
import type { ApiError } from "@/lib/types/api";
import { ingestRateLimitHeaders } from "@/lib/stores/useRateLimitStore";

const backendUrl =
  process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:8000/api";

const apiClient = axios.create({
  baseURL: backendUrl,
  withCredentials: true,
  withXSRFToken: true,
  headers: {
    Accept: "application/json",
  },
});

// Global response interceptor. Toasting is handled at the React Query layer
// (`QueryCache` + `MutationCache` in `lib/queryClient.ts`) so that mutation
// retries can show a single retry indicator instead of one toast per attempt.
// This interceptor is limited to global side effects that cannot be expressed
// at the React Query layer — i.e., redirecting on 401.
/**
 * Custom event name dispatched on every 401 response. The `AuthContext`
 * provider listens for it and resets the user to `null`. This indirection is
 * necessary because the axios instance lives outside of React and cannot
 * import a hook directly. The provider re-exports this constant so component
 * code can subscribe without having to import from the API layer.
 */
export const AUTH_UNAUTHORIZED_EVENT = "auth:unauthorized";

apiClient.interceptors.response.use(
  (response) => {
    // Feature 05: every response carries X-RateLimit-* headers (see
    // security_architecture.md → Rate limiting). Push into the global
    // store so the banner/modal/toast reflect the freshest tier.
    ingestRateLimitHeaders(response.headers as Record<string, unknown>);
    return response;
  },
  (error: AxiosError<ApiError>) => {
    if (error.response) {
      ingestRateLimitHeaders(error.response.headers as Record<string, unknown>);
    }
    if (error.response?.status === 401 && typeof window !== "undefined") {
      // Notify the AuthContext so the in-memory user is cleared even if the
      // request originated from React Query (e.g. a background refetch). The
      // event fires regardless of which page the user is on so the global
      // auth state stays consistent.
      window.dispatchEvent(new CustomEvent(AUTH_UNAUTHORIZED_EVENT));

      // Avoid a redirect loop if we're already on an auth page — the login
      // form itself returns 401 on bad credentials and we want the component
      // to render an inline error instead of bouncing the user away. The
      // session-restoration call (`GET /auth/user`) also returns 401 for
      // unauthenticated visitors viewing public/marketing pages, so we never
      // redirect from there either.
      const path = window.location.pathname;
      const url = error.config?.url ?? "";
      const onAuthPage =
        path.startsWith("/login") ||
        path.startsWith("/register") ||
        path.startsWith("/verify-email");
      const isSessionProbe = url.endsWith("/auth/user");
      if (!onAuthPage && !isSessionProbe) {
        window.location.href = "/login";
      }
    }
    return Promise.reject(error);
  }
);

/**
 * Wraps `apiClient.post` with an optional `Idempotency-Key` header. Used for
 * non-idempotent POST routes (create, fork, commit, merge, log) to prevent
 * duplicate resource creation across network retries. The backend
 * `EnsureIdempotency` middleware replays the cached response on duplicate
 * keys, so the same key on a retry is safe.
 *
 * The key must be generated ONCE per user action (at the `mutate()` call
 * site) and reused across all React Query retry attempts — this is enforced
 * by passing the key through `variables` so retries of the same mutation
 * receive the same key.
 */
export function idempotentPost<T>(
  url: string,
  data?: unknown,
  idempotencyKey?: string
) {
  return apiClient.post<T>(url, data, {
    headers: idempotencyKey ? { "Idempotency-Key": idempotencyKey } : undefined,
  });
}

/**
 * Extracts a user-facing error message from an axios error. Prefers the
 * first validation field error (422), then the API `message` field, then
 * a network fallback, then a generic fallback. Never returns an empty
 * string.
 */
export function extractErrorMessage(error: unknown): string {
  if (axios.isAxiosError(error)) {
    const data = error.response?.data as ApiError | undefined;
    if (data?.errors) {
      const firstField = Object.values(data.errors)[0];
      if (Array.isArray(firstField) && firstField.length > 0) {
        return firstField[0];
      }
    }
    if (data?.message) return data.message;
    if (!error.response) {
      return "Network error. Please check your connection.";
    }
  }
  if (error instanceof Error && error.message) return error.message;
  return "Something went wrong. Please try again.";
}

/**
 * Returns `true` if the error represents a transient failure that is safe to
 * retry. Retryable: network errors (no response), 5xx server errors, 408
 * Request Timeout, 429 Too Many Requests. All other 4xx responses are
 * non-retryable because repeating the request would not change the outcome.
 */
export function isRetryableError(error: unknown): boolean {
  if (!axios.isAxiosError(error)) return false;
  if (!error.response) return true; // network error / timeout
  const status = error.response.status;
  if (status >= 500 && status < 600) return true;
  if (status === 408 || status === 429) return true;
  return false;
}

/**
 * Generates a fresh idempotency key (UUID v4) for a mutation. Use at the
 * `mutate()` call site so React Query reuses the same key across retry
 * attempts of the same logical action.
 */
export function newIdempotencyKey(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  // Fallback for environments without crypto.randomUUID (older Safari, tests).
  return `${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;
}

/**
 * Thrown by `parseResponse` when an API response does not match the zod
 * schema that guards its endpoint. The MutationCache / QueryCache handlers
 * in `lib/queryClient.ts` special-case this class so users see a distinct
 * toast and retries are disabled (a shape mismatch will not resolve on
 * retry). The `endpoint` + `issues` fields are printed to the console so a
 * developer poking at the browser console gets the exact mismatch path.
 *
 * Reaudit 1 Phase 8 — runtime guard for the H2 failure mode where the
 * frontend TS type disagreed with the wire format and every test mock
 * conformed to the lie.
 */
export class ApiShapeError extends Error {
  readonly endpoint: string;
  readonly issues: ZodError["issues"];

  constructor(endpoint: string, cause: ZodError) {
    super(`API response shape mismatch at ${endpoint}`);
    this.name = "ApiShapeError";
    this.endpoint = endpoint;
    this.issues = cause.issues;
  }
}

/**
 * Parses an API response body through a zod schema and throws
 * `ApiShapeError` on mismatch. Use at every `lib/api/*.ts` call site:
 *
 * ```ts
 * const res = await apiClient.get("/workouts/1");
 * return parseResponse(WorkoutShowResponseSchema, res.data, "GET /workouts/:id");
 * ```
 *
 * Do NOT use on error responses. Axios error `response.data` can be any
 * of Laravel 422, Laravel 500, nginx 502, or a network timeout with no
 * body — parsing those shapes would break the existing `extractErrorMessage`
 * handler. Only success paths get validated.
 */
export function parseResponse<T>(
  schema: ZodType<T>,
  data: unknown,
  endpoint: string
): T {
  const result = schema.safeParse(data);
  if (result.success) return result.data;
  if (typeof console !== "undefined") {
    console.error(
      `[ApiShapeError] ${endpoint}`,
      result.error.issues,
      "payload:",
      data
    );
  }
  throw new ApiShapeError(endpoint, result.error);
}

export default apiClient;
