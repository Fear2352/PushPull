import { notFound } from "next/navigation";
import { FollowListClient } from "@/components/users/FollowListClient";

export default async function FollowingPage({
  params,
}: {
  params: Promise<{ username: string }>;
}) {
  const { username } = await params;
  const decoded = decodeURIComponent(username).trim();
  if (decoded.length === 0 || /[\\/\u0000-\u001f]/.test(decoded)) {
    notFound();
  }
  return <FollowListClient username={decoded} kind="following" />;
}
