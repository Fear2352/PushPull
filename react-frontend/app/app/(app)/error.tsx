"use client";

import Link from "next/link";

export default function AppError({
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <main className="error-boundary-page">
      <div className="error-boundary-inner">
        <span className="error-boundary-code">!</span>
        <h1 className="error-boundary-headline">Something went wrong</h1>
        <p className="error-boundary-sub">
          An unexpected error occurred while loading this page. You can try
          again or return to your dashboard.
        </p>
        <div className="error-boundary-actions">
          <button type="button" className="btn-primary" onClick={() => reset()}>
            Try again
          </button>
          <Link href="/dashboard" className="btn-ghost">
            Back to Dashboard
          </Link>
        </div>
      </div>
    </main>
  );
}
