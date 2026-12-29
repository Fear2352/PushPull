import StarredClient from "./StarredClient";

/**
 * Server wrapper. The client child uses `useSearchParams`, which requires
 * a `<Suspense>` boundary in the App Router — it's set up inside
 * `StarredClient` itself so the loading shell mirrors the page chrome.
 */
export default function StarredPage() {
  return <StarredClient />;
}
