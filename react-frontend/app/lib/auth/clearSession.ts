import type { QueryClient } from "@tanstack/react-query";

/**
 * Reset React Query cache after a successful account-deletion confirm
 * (`delete_account.md` Phase B). The backend has already invalidated the
 * session + Sanctum tokens inside the cascade transaction, so the server-side
 * auth surface is gone — this utility's only job is to drop any cached data
 * the user shouldn't see again (their library, logs, etc.) before the
 * post-deletion redirect lands them on `/?account-deleted=1`.
 *
 * Cookie-based Sanctum: the session cookie is HttpOnly + already invalidated
 * server-side. No client-side cookie removal is needed — the next request
 * with the stale cookie will 401 and the existing axios interceptor will
 * fire the `AUTH_UNAUTHORIZED_EVENT` that the AuthContext listens to.
 *
 * Caller is responsible for clearing AuthContext's user via the regular
 * `logout()` flow (which is best-effort — the server-side session is gone,
 * but the call wraps any failure in a try/catch and clears local state).
 */
export function clearSession(queryClient: QueryClient): void {
  queryClient.removeQueries();
}
