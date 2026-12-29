/**
 * Generic placeholder for app routes that have not yet been implemented.
 * Used by all `(app)/*` stub pages so the sidebar links are reachable
 * during phases 4–6, before the real pages land in phases 7+.
 */
export function PlaceholderPage({
  title,
  phase,
  description,
}: {
  title: string;
  phase: string;
  description?: string;
}) {
  return (
    <section className="app-placeholder" aria-labelledby="placeholder-title">
      <h1 id="placeholder-title">{title}</h1>
      <p>
        {description ??
          `This page is a placeholder. The full implementation lands in ${phase}.`}
      </p>
    </section>
  );
}
