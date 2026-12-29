import { notFound } from "next/navigation";
import NewBundleCommitClient from "./NewBundleCommitClient";
import {
  isValidSlug,
  isValidUsernameSegment,
} from "@/lib/urls/slugValidation";

/**
 * Server-component wrapper. Awaits async params (Next.js 16), validates
 * the username + slug segments, and delegates to the client child.
 */
export default async function NewBundleCommitPage({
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
    <NewBundleCommitClient username={decodedUsername} slug={decodedSlug} />
  );
}
