import { notFound } from "next/navigation";
import ExerciseStatsDetailClient from "./ExerciseStatsDetailClient";

/**
 * /stats/users/[username]/exercises/[slug] — per-exercise stats detail page.
 *
 * Stats slug rework (FS1): the route moved from `/stats/exercises/[id]` to
 * `/stats/users/[username]/exercises/[slug]` so the address bar is
 * human-readable and consistent with the repo slug rework. The server
 * component decodes, validates, and passes both segments to the client child.
 */
export default async function ExerciseStatsDetailPage({
  params,
}: {
  params: Promise<{ username: string; slug: string }>;
}) {
  const { username, slug } = await params;
  const decodedUsername = decodeURIComponent(username).trim();
  const decodedSlug = decodeURIComponent(slug).trim();

  if (decodedUsername.length === 0 || /[\\/\u0000-\u001f]/.test(decodedUsername)) notFound();
  if (decodedSlug.length === 0 || /[\\/\u0000-\u001f]/.test(decodedSlug)) notFound();

  return <ExerciseStatsDetailClient username={decodedUsername} slug={decodedSlug} />;
}
