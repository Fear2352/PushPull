import { notFound } from "next/navigation";
import ProgramDetailClient from "./ProgramDetailClient";
import {
  isValidSlug,
  isValidUsernameSegment,
} from "@/lib/urls/slugValidation";

export default async function ProgramDetailPage({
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
    <ProgramDetailClient username={decodedUsername} slug={decodedSlug} />
  );
}
