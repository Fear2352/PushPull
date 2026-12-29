"use client";

import { Share2 } from "lucide-react";
import { toast } from "sonner";

/**
 * Share affordance for public and unlisted assets. Copies the canonical
 * URL to the clipboard and toasts on success/failure. The component
 * renders nothing for private assets (you cannot share what others
 * cannot see).
 *
 * The URL is constructed by the caller — typically `${window.location.origin}${path}`
 * — so the button stays agnostic of asset shape and route conventions.
 */
export function ShareButton({
  url,
  visibility,
  label = "Share",
}: {
  url: string;
  visibility: string;
  label?: string;
}) {
  if (visibility !== "public" && visibility !== "unlisted") {
    return null;
  }

  const handleClick = async () => {
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(url);
        toast.success("Link copied!");
        return;
      }
      // Fallback for environments without the Clipboard API.
      throw new Error("Clipboard API unavailable");
    } catch {
      toast.error("Couldn't copy link — please copy it manually.");
    }
  };

  return (
    <button
      type="button"
      onClick={handleClick}
      className="share-button"
      aria-label="Copy share link"
    >
      <Share2 size={14} aria-hidden="true" />
      {label}
    </button>
  );
}
