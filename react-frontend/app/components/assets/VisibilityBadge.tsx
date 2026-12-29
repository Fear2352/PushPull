import { Globe, Link as LinkIcon, Lock } from "lucide-react";

/**
 * Small colored badge denoting an asset's visibility. Color tokens:
 *   public   → green
 *   unlisted → yellow
 *   private  → grey
 *
 * Accepts a permissive `string` so consumers can pass `asset.visibility`
 * straight from the API without first narrowing it. Unknown values render
 * as a generic grey badge.
 */
export type Visibility = "public" | "unlisted" | "private";

const ICONS: Record<Visibility, React.ReactNode> = {
  public: <Globe size={11} aria-hidden="true" />,
  unlisted: <LinkIcon size={11} aria-hidden="true" />,
  private: <Lock size={11} aria-hidden="true" />,
};

const LABELS: Record<Visibility, string> = {
  public: "Public",
  unlisted: "Unlisted",
  private: "Private",
};

function normalize(value: string): Visibility {
  if (value === "public" || value === "unlisted" || value === "private") {
    return value;
  }
  return "private";
}

export function VisibilityBadge({ visibility }: { visibility: string }) {
  const v = normalize(visibility);
  return (
    <span
      className="visibility-badge"
      data-visibility={v}
      title={`Visibility: ${LABELS[v]}`}
    >
      {ICONS[v]}
      {LABELS[v]}
    </span>
  );
}
