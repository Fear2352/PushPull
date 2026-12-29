"use client";

import {
  QueryClient,
  QueryCache,
  MutationCache,
  type Mutation,
} from "@tanstack/react-query";
import { toast } from "sonner";
import {
  ApiShapeError,
  extractErrorMessage,
  isRetryableError,
  newIdempotencyKey,
} from "@/lib/api/apiConfig";

export const STALE_TIMES = {
  lookups: 24 * 60 * 60 * 1000, // 24h — muscles, categories, block types
  profile: 5 * 60 * 1000, // 5m  — user profiles, follower counts
  library: 30 * 1000, // 30s — own assets
  commits: 60 * 1000, // 60s — commit history
} as const;

/**
 * Maximum number of retry attempts after the initial failure. With this set
 * to 2, a failing mutation is attempted up to 3 times total (initial + 2
 * retries). This pairs with the backend `Idempotency-Key` middleware so
 * retries of non-idempotent POST routes are safe.
 */
export const MAX_MUTATION_RETRIES = 2;

/**
 * Exponential backoff with a 10s ceiling. React Query passes the PRE-increment
 * failure count (0 before the first retry, 1 before the second). Produces
 * 1s → 2s → 4s → 8s → 10s.
 */
export function mutationRetryDelay(failureCount: number): number {
  return Math.min(1000 * 2 ** failureCount, 10000);
}

/**
 * Mutation retry predicate. React Query calls this with `failureCount`
 * starting at 0 before the first retry. Returns `true` for transient
 * failures (network errors, 5xx, 408, 429) until the retry cap is reached.
 *
 * Never retries on `ApiShapeError` — a schema mismatch will not resolve on
 * retry, and retrying would just burn extra requests before the user sees
 * the "unexpected data" toast.
 */
export function mutationRetry(
  failureCount: number,
  error: unknown
): boolean {
  if (error instanceof ApiShapeError) return false;
  if (failureCount >= MAX_MUTATION_RETRIES) return false;
  return isRetryableError(error);
}

/**
 * Message shown for `ApiShapeError`. Deliberately blunt — the user is not
 * at fault, and there's nothing they can do except wait for a backend
 * fix. Matches the tone of unexpected-server-error strings elsewhere in
 * the app. Exported for tests.
 */
export const SHAPE_ERROR_MESSAGE =
  "The server returned data this app didn't expect. The team has been notified.";

function mutationToastId(mutationId: number): string {
  return `mutation-${mutationId}`;
}

function hasIdempotencyKey(
  value: unknown
): value is Record<string, unknown> & { idempotencyKey: unknown } {
  return (
    value !== null &&
    typeof value === "object" &&
    "idempotencyKey" in (value as Record<string, unknown>)
  );
}

/**
 * Manually re-runs a failed mutation from the retry toast's "Retry" action.
 * If the mutation's variables carried an `idempotencyKey` field, a fresh key
 * is substituted so the backend treats this as a new request instead of
 * replaying the cached failure response.
 */
function executeManualRetry(
  mutation: Mutation<unknown, unknown, unknown, unknown>
): void {
  const vars = mutation.state.variables;
  if (hasIdempotencyKey(vars)) {
    mutation.execute({
      ...vars,
      idempotencyKey: newIdempotencyKey(),
    } as never);
  } else {
    mutation.execute(vars as never);
  }
}

function errorStatus(error: unknown): number | undefined {
  if (error != null && typeof error === "object" && "response" in error) {
    const response = (error as { response?: { status?: unknown } }).response;
    if (response && typeof response.status === "number") {
      return response.status;
    }
  }
  return undefined;
}

let clientSingleton: QueryClient | undefined;

function makeQueryClient() {
  const queryCache = new QueryCache({
    onError: (error, query) => {
      // Reaudit 1 Phase 8.5: schema drift gets a distinct toast so the
      // user doesn't see a generic axios "Something went wrong" message
      // when the real issue is a backend/frontend contract mismatch.
      // The actual ZodError issues are already logged to console by
      // `parseResponse` — the toast is the user-facing surface only.
      if (error instanceof ApiShapeError) {
        toast.error(SHAPE_ERROR_MESSAGE);
        return;
      }
      const status = errorStatus(error);
      // 401 is handled by the axios interceptor (redirect to /login).
      // 422 on a query is unusual and best surfaced by the caller, not a
      // generic toast — swallow silently.
      if (status === 401 || status === 422) return;
      // Queries that opt in via `meta: { silentErrors: true }` (e.g. the
      // top-bar autocomplete — feature 09) suppress the generic error
      // toast. Rate-limit errors are still reflected in the global
      // banner/modal via the axios interceptor → `useRateLimitStore`,
      // and a transient background-autocomplete blip should not interrupt
      // the user with a red toast.
      const silent =
        query.options.meta != null &&
        (query.options.meta as Record<string, unknown>).silentErrors === true;
      if (silent) return;
      toast.error(extractErrorMessage(error));
    },
  });

  const mutationCache = new MutationCache({
    onError: (error, _variables, _context, mutation) => {
      // Final failure — all retries have been exhausted (or the error was
      // non-retryable). Intermediate retry indicators are handled by the
      // subscribe() listener below.

      // Reaudit 1 Phase 8.5: schema drift gets a dedicated toast with NO
      // retry action — the failure mode won't resolve on re-fire.
      if (error instanceof ApiShapeError) {
        toast.error(SHAPE_ERROR_MESSAGE, {
          id: mutationToastId(mutation.mutationId),
        });
        return;
      }

      const status = errorStatus(error);

      // 401: interceptor redirects to /login. Dismiss any pending retry toast
      //      and skip error toast so we don't pile UI on top of a navigation.
      // 422: inline field errors are handled at the form level, never a toast.
      if (status === 401 || status === 422) {
        toast.dismiss(mutationToastId(mutation.mutationId));
        return;
      }

      // Mutations that opt-in via `meta: { handles409: true }` (e.g., the
      // bundle merge mutation in Phase 12) handle 409 themselves by
      // rendering a domain-specific UI instead of a toast. We dismiss
      // any retry toast and stay silent so the in-component handler can
      // take over.
      const handles409 =
        mutation.options.meta != null &&
        (mutation.options.meta as Record<string, unknown>).handles409 === true;
      if (status === 409 && handles409) {
        toast.dismiss(mutationToastId(mutation.mutationId));
        return;
      }

      toast.error(extractErrorMessage(error), {
        id: mutationToastId(mutation.mutationId),
        duration: Infinity,
        action: {
          label: "Retry",
          onClick: () => executeManualRetry(mutation),
        },
      });
    },
    onSuccess: (_data, _variables, _context, mutation) => {
      toast.dismiss(mutationToastId(mutation.mutationId));
    },
  });

  // Retry indicator: the `failed` action fires after each intermediate failure
  // that will be retried. MutationCache.onError only fires on the FINAL
  // failure, so we need this subscription to surface "Retrying in Xs..." while
  // the retries are in flight.
  //
  // Retryer semantics (query-core 5.95): failureCount is PRE-incremented for
  // the retry() and retryDelay() calls, then POST-incremented before
  // dispatching the 'failed' action. So failureCount values seen here are
  // 1, 2, ... and the corresponding delay used by the retryer was
  // computed with (failureCount - 1).
  mutationCache.subscribe((event) => {
    if (event.type !== "updated") return;
    if (event.action.type !== "failed") return;

    const { mutation } = event;
    const { failureCount, error } = event.action;
    if (failureCount < 1) return;

    const delay = mutationRetryDelay(failureCount - 1);
    const seconds = Math.max(1, Math.ceil(delay / 1000));

    toast.loading(`Request failed. Retrying in ${seconds}s...`, {
      id: mutationToastId(mutation.mutationId),
      description: extractErrorMessage(error),
      duration: delay + 2000,
    });
  });

  return new QueryClient({
    queryCache,
    mutationCache,
    defaultOptions: {
      queries: {
        staleTime: STALE_TIMES.library,
        refetchOnWindowFocus: false,
        retry: 1,
      },
      mutations: {
        retry: mutationRetry,
        retryDelay: mutationRetryDelay,
      },
    },
  });
}

export function getQueryClient() {
  if (typeof window === "undefined") {
    // Server: always create a new client (no shared cache across requests)
    return makeQueryClient();
  }
  // Browser: reuse a singleton so cached data survives route transitions
  if (!clientSingleton) {
    clientSingleton = makeQueryClient();
  }
  return clientSingleton;
}
