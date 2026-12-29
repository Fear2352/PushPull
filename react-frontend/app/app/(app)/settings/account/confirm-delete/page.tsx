import { Suspense } from "react";
import { ConfirmDeleteClient } from "./ConfirmDeleteClient";

/**
 * `/settings/account/confirm-delete` — landing page for the email link issued
 * by `POST /user/me/delete-request` (`delete_account.md` Phase B.3).
 *
 * Auth-gated by the parent `(app)/layout.tsx`'s `<RequireAuth>` wrapper. The
 * email link is NOT a magic-login: if the user is logged out (or in a
 * different account) they are redirected to login first; the backend
 * additionally enforces `email-on-link === session.user.email` so a logged-in
 * different user cannot consume someone else's token.
 *
 * `<Suspense>` boundary because `useSearchParams` requires it during static
 * generation — Next.js 15+ rule.
 */
export default function ConfirmDeletePage() {
  return (
    <Suspense fallback={null}>
      <ConfirmDeleteClient />
    </Suspense>
  );
}
