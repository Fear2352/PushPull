import { notFound } from "next/navigation";
import NewWorkoutCommitClient from "./NewWorkoutCommitClient";
import {
  isValidSlug,
  isValidUsernameSegment,
} from "@/lib/urls/slugValidation";

export default async function NewWorkoutCommitPage({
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
    <NewWorkoutCommitClient username={decodedUsername} slug={decodedSlug} />
  );
}
