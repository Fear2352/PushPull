import LibraryHubClient from "./LibraryHubClient";

/**
 * Server wrapper for the unified library hub. The client child uses
 * `useSearchParams`, which requires a `<Suspense>` boundary in the App
 * Router — set up inside the client component itself.
 */
export default function LibraryPage() {
  return <LibraryHubClient />;
}
