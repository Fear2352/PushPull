"use client";

import Link from "next/link";

export default function GlobalError({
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
          An unexpected error occurred. You can try again, or head back home.
        </p>
        <div className="error-boundary-actions">
          <button type="button" className="btn-primary" onClick={() => reset()}>
            Try again
          </button>
          <Link href="/" className="btn-ghost">
            Back to Home
          </Link>
        </div>
      </div>
    </main>
  );
}
