import { notFound } from "next/navigation";
import WorkoutDetailClient from "./WorkoutDetailClient";
import {
  isValidSlug,
  isValidUsernameSegment,
} from "@/lib/urls/slugValidation";

export default async function WorkoutDetailPage({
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
    <WorkoutDetailClient username={decodedUsername} slug={decodedSlug} />
  );
}
