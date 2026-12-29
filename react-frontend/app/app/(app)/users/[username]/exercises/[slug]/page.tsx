import { notFound } from "next/navigation";
import ExerciseDetailClient from "./ExerciseDetailClient";
import {
  isValidUsernameSegment,
  isValidSlug,
} from "@/lib/urls/slugValidation";

/**
 * Server component wrapper for the exercise detail route. Next.js 16 made
 * dynamic route params async, so we await them here and pass plain string
 * props to the client child.
 *
 * The server-side validation rejects control characters, path separators,
 * and malformed slugs before the client boundary; full visibility and 404
 * handling is delegated to the API call inside the client component.
 */
export default async function ExerciseDetailPage({
  params,
}: {
  params: Promise<{ username: string; slug: string }>;
}) {
  const { username, slug } = await params;
  const decodedUsername = decodeURIComponent(username);
  const decodedSlug = decodeURIComponent(slug);
  if (!isValidUsernameSegment(decodedUsername)) notFound();
  if (!isValidSlug(decodedSlug)) notFound();
  return (
    <ExerciseDetailClient username={decodedUsername} slug={decodedSlug} />
  );
}
