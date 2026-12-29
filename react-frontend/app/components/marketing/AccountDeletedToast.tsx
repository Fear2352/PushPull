"use client";

import { useEffect, useRef, Suspense } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { toast } from "sonner";

/**
 * One-shot toast trigger for `/?account-deleted=1` (`delete_account.md` Phase
 * B.3). After a successful account-deletion confirm the user is redirected to
 * the marketing home with the param appended; this component reads it once,
 * fires a sonner toast, then strips the param via `router.replace("/")` so a
 * page refresh doesn't re-fire the toast.
 *
 * The `<Suspense>` boundary is mandatory — `useSearchParams` opts the page
 * out of static generation when used directly, so wrapping in Suspense lets
 * Next.js still pre-render the marketing landing.
 */
function AccountDeletedToastInner() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const fired = useRef(false);

  useEffect(() => {
    if (fired.current) return;
    if (searchParams.get("account-deleted") !== "1") return;
    fired.current = true;
    toast.success(
      "Your account has been deleted. Thank you for using Push-Pull."
    );
    router.replace("/");
  }, [router, searchParams]);

  return null;
}

export function AccountDeletedToast() {
  return (
    <Suspense fallback={null}>
      <AccountDeletedToastInner />
    </Suspense>
  );
}
