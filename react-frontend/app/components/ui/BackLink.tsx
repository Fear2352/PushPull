import Link from "next/link";
import { ArrowLeft } from "lucide-react";

/**
 * Top-of-page back affordance. Lives inside `.page-header` above the
 * title. The icon is baseline-aligned with the label via flex, which
 * fixes MT-53's "left-arrow floats above the text" look the bare
 * "← Back" string produced.
 */
export function BackLink({ href, label }: { href: string; label: string }) {
  return (
    <Link href={href} className="back-link">
      <ArrowLeft size={16} aria-hidden="true" />
      <span>Back to {label}</span>
    </Link>
  );
}
