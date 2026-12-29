import { notFound } from "next/navigation";
import UserProfileClient from "./UserProfileClient";

/**
 * Server component wrapper. Awaits the async dynamic params and forwards a
 * validated, plain `username` string to the client component. Username
 * validation here is intentionally minimal — the API ultimately decides
 * whether the user exists, but we reject obviously bad inputs (empty,
 * traversal attempts, control chars) before round-tripping to the API.
 */
export default async function UserProfilePage({
  params,
}: {
  params: Promise<{ username: string }>;
}) {
  const { username } = await params;
  const decoded = decodeURIComponent(username).trim();
  if (decoded.length === 0 || /[\\/\u0000-\u001f]/.test(decoded)) {
    notFound();
  }
  return <UserProfileClient username={decoded} />;
}
