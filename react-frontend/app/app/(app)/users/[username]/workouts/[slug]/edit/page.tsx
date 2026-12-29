import { notFound } from "next/navigation";
import EditWorkoutClient from "./EditWorkoutClient";
import {
  isValidSlug,
  isValidUsernameSegment,
} from "@/lib/urls/slugValidation";

export default async function EditWorkoutPage({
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
    <EditWorkoutClient username={decodedUsername} slug={decodedSlug} />
  );
}
