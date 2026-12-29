import { notFound } from "next/navigation";
import EditBundleClient from "./EditBundleClient";
import {
  isValidSlug,
  isValidUsernameSegment,
} from "@/lib/urls/slugValidation";

export default async function EditBundlePage({
  params,
}: {
  params: Promise<{ username: string; slug: string }>;
}) {
  const { username, slug } = await params;
  const decodedUsername = decodeURIComponent(username);
  const decodedSlug = decodeURIComponent(slug);
  if (!isValidUsernameSegment(decodedUsername)) notFound();
  if (!isValidSlug(decodedSlug)) notFound();
  return <EditBundleClient username={decodedUsername} slug={decodedSlug} />;
}
