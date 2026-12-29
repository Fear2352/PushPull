import { notFound } from "next/navigation";
import EditProgramClient from "./EditProgramClient";
import {
  isValidSlug,
  isValidUsernameSegment,
} from "@/lib/urls/slugValidation";

export default async function EditProgramPage({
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
    <EditProgramClient username={decodedUsername} slug={decodedSlug} />
  );
}
