import { notFound } from "next/navigation";
import LogDetailClient from "./LogDetailClient";

/**
 * Server-component wrapper. The `[logId]` URL segment now carries the
 * per-user `user_log_index` (log_user_index.md Phase B); the segment
 * directory name is kept for stability — only the resolution semantics
 * changed. Backend resolves the value against the auth user's
 * (user_id, user_log_index) pair, so cross-user enumeration is blocked.
 */
export default async function LogDetailPage({
  params,
}: {
  params: Promise<{ logId: string }>;
}) {
  const { logId } = await params;
  const numericIndex = Number(logId);
  if (!Number.isInteger(numericIndex) || numericIndex <= 0) {
    notFound();
  }
  return <LogDetailClient logIndex={numericIndex} />;
}
