import { Suspense } from "react";
import { PageHeader } from "@/components/ui/PageHeader";
import DiscoverClient from "./DiscoverClient";

/**
 * Server wrapper for the /discover page. The client child uses
 * `useSearchParams`, which requires a `<Suspense>` boundary in the App
 * Router (or `next build` will fail to statically prerender the route).
 */
export default function DiscoverPage() {
  return (
    <Suspense
      fallback={
        <section className="app-page discover-page">
          <PageHeader
            title="Discover"
            description="Browse public exercises, bundles, workouts, and programs from the community."
          />
          <div className="discover-loading" role="status">
            Loading...
          </div>
        </section>
      }
    >
      <DiscoverClient />
    </Suspense>
  );
}
