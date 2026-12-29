"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  getAuthUser,
  getCsrfCookie,
  isLoginOtpRequired,
  isLoginTotpRequired,
  login as loginRequest,
  logout as logoutRequest,
  register as registerRequest,
  verifyLogin2fa as verifyLogin2faRequest,
  verifyLoginOtp as verifyLoginOtpRequest,
} from "@/lib/api/auth";
import { AUTH_UNAUTHORIZED_EVENT } from "@/lib/api/apiConfig";
import type { User } from "@/lib/types";

// Re-export so consumers (component code, tests) can import the event name
// from the context module they already depend on.
export { AUTH_UNAUTHORIZED_EVENT };

/**
 * Discriminated result of `login()` so the caller can route accordingly.
 *
 *   - `{ kind: 'session', user }` — credentials valid, no 2FA gate, the
 *     auth user is now in the in-memory store and the session cookie
 *     is live.
 *   - `{ kind: 'email_otp_required', email, maskedEmail }` — credentials
 *     valid, but the user has email-OTP enabled. NO session yet. The
 *     LoginPage uses this to navigate to `/login/otp`. The `email`
 *     value is the raw address (the user just typed it) and is needed
 *     for the verify call; `maskedEmail` is the backend-shaped string
 *     suitable for direct rendering.
 *   - `{ kind: 'totp_required', email, maskedEmail }` — credentials
 *     valid, user has TOTP confirmed. NO session yet. The LoginPage
 *     uses this to navigate to `/login/2fa`.
 *
 * Two-Factor Auth Phases B + C (2026-04-25).
 */
export type LoginResult =
  | { kind: "session"; user: User }
  | { kind: "email_otp_required"; email: string; maskedEmail: string }
  | { kind: "totp_required"; email: string; maskedEmail: string };

export interface AuthContextValue {
  user: User | null;
  /**
   * `true` while the initial session-restoration call to `GET /auth/user` is
   * in flight. Pages that gate on auth (e.g. `RequireAuth`) MUST wait until
   * `loading` flips to `false` before deciding whether to render or redirect,
   * otherwise they will flash the login page on every refresh.
   */
  loading: boolean;
  login: (email: string, password: string) => Promise<LoginResult>;
  /**
   * Submit the email-OTP code after `login()` returned `email_otp_required`.
   * On success the user is logged in and the in-memory user is set; on
   * failure a 422 is thrown for the caller to surface inline.
   */
  verifyLoginOtp: (email: string, code: string) => Promise<User>;
  /**
   * Submit a TOTP or recovery code after `login()` returned
   * `totp_required`. The single `code` parameter accepts either form;
   * the backend tries TOTP first and falls through to recovery-code
   * consumption on miss.
   */
  verifyLogin2fa: (email: string, code: string) => Promise<User>;
  register: (
    username: string,
    email: string,
    password: string,
    passwordConfirmation: string,
    termsAccepted: boolean
  ) => Promise<User>;
  logout: () => Promise<void>;
  /**
   * Replace the in-memory auth user after a successful profile update
   * (`PUT /auth/user`). Pages that mutate the user (settings/profile) call
   * this with the freshly returned UserResource so the sidebar/profile
   * pages reflect the change without a full refetch.
   */
  updateUser: (user: User) => void;
}

const AuthContext = createContext<AuthContextValue | undefined>(undefined);

function isUserResponse(value: unknown): value is { data: User } {
  return (
    typeof value === "object" &&
    value !== null &&
    "data" in value &&
    typeof (value as { data: unknown }).data === "object" &&
    (value as { data: unknown }).data !== null
  );
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);
  // Tracks whether the initial session-restoration call has resolved. Guards
  // against a stale `setLoading(false)` if the provider unmounts mid-request
  // (StrictMode double-mount in development).
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    let cancelled = false;

    (async () => {
      try {
        const response = await getAuthUser();
        if (cancelled || !mountedRef.current) return;
        setUser(response.data.data);
      } catch {
        // 401 means there is no active session — that is the expected path
        // for a fresh visit. The axios interceptor handles redirects on
        // protected routes; here we just record the unauthenticated state.
        if (cancelled || !mountedRef.current) return;
        setUser(null);
      } finally {
        if (cancelled || !mountedRef.current) return;
        setLoading(false);
      }
    })();

    return () => {
      cancelled = true;
      mountedRef.current = false;
    };
  }, []);

  // React to forced logouts from the axios interceptor (any 401 response).
  useEffect(() => {
    if (typeof window === "undefined") return;
    const handler = () => setUser(null);
    window.addEventListener(AUTH_UNAUTHORIZED_EVENT, handler);
    return () => window.removeEventListener(AUTH_UNAUTHORIZED_EVENT, handler);
  }, []);

  const login = useCallback(
    async (email: string, password: string): Promise<LoginResult> => {
      // Sanctum requires a fresh CSRF cookie before any state-changing request
      // on a session that does not yet have one. Calling it before every login
      // is the simplest correct strategy.
      await getCsrfCookie();
      const response = await loginRequest({ email, password });

      // 2FA paths: backend returned a `{ next, email }` envelope. No
      // session yet; pass the masked + raw email back to the caller so
      // it can route to the appropriate code-entry page and the verify
      // call can be made.
      if (isLoginTotpRequired(response.data)) {
        return {
          kind: "totp_required",
          email,
          maskedEmail: response.data.email,
        };
      }

      if (isLoginOtpRequired(response.data)) {
        return {
          kind: "email_otp_required",
          email,
          maskedEmail: response.data.email,
        };
      }

      if (!isUserResponse(response.data)) {
        throw new Error("Login response missing user data.");
      }
      setUser(response.data.data);
      return { kind: "session", user: response.data.data };
    },
    [],
  );

  const verifyLoginOtp = useCallback(
    async (email: string, code: string): Promise<User> => {
      const response = await verifyLoginOtpRequest({ email, code });
      if (!isUserResponse(response.data)) {
        throw new Error("Login OTP verify response missing user data.");
      }
      setUser(response.data.data);
      return response.data.data;
    },
    [],
  );

  const verifyLogin2fa = useCallback(
    async (email: string, code: string): Promise<User> => {
      const response = await verifyLogin2faRequest({ email, code });
      if (!isUserResponse(response.data)) {
        throw new Error("Login 2FA verify response missing user data.");
      }
      setUser(response.data.data);
      return response.data.data;
    },
    [],
  );

  const register = useCallback(
    async (
      username: string,
      email: string,
      password: string,
      passwordConfirmation: string,
      termsAccepted: boolean
    ) => {
      await getCsrfCookie();
      const response = await registerRequest({
        username,
        email,
        password,
        password_confirmation: passwordConfirmation,
        terms_accepted: termsAccepted,
      });
      if (!isUserResponse(response.data)) {
        throw new Error("Register response missing user data.");
      }
      setUser(response.data.data);
      return response.data.data;
    },
    []
  );

  const logout = useCallback(async () => {
    try {
      await logoutRequest();
    } catch {
      // Swallow network/server errors. The user pressed "logout" — their
      // intent is unambiguous, we always clear the local user, and the
      // server will expire the session on its own timeout if the call
      // dropped. Re-throwing would force every caller to write a try/catch
      // for a non-actionable failure.
    }
    setUser(null);
  }, []);

  const updateUser = useCallback((next: User) => {
    setUser(next);
  }, []);

  const value = useMemo<AuthContextValue>(
    () => ({
      user,
      loading,
      login,
      verifyLoginOtp,
      verifyLogin2fa,
      register,
      logout,
      updateUser,
    }),
    [
      user,
      loading,
      login,
      verifyLoginOtp,
      verifyLogin2fa,
      register,
      logout,
      updateUser,
    ],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (ctx === undefined) {
    throw new Error("useAuth must be used within an AuthProvider");
  }
  return ctx;
}
