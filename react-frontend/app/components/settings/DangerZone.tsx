"use client";

import { useState } from "react";
import axios from "axios";
import { toast } from "sonner";
import { useAuth } from "@/lib/context/AuthContext";
import { fetchProfileExport } from "@/lib/api/auth";
import { DeleteAccountDialog } from "./DeleteAccountDialog";

/**
 * Danger Zone — destructive account-level affordances on `/settings/account`.
 *
 * Two rows:
 *  1. **Download a copy of my data** (`delete_account.md` Phase C) — fetches
 *     `/user/me/export` as a blob and triggers a browser download. Loading
 *     state lives on the row's button so the user gets feedback during the
 *     synchronous-but-not-instant export build.
 *  2. **Delete my account permanently** — opens `<DeleteAccountDialog />`.
 *
 * Layout: red-accented card border to differentiate from the regular
 * `.settings-form` cards above it.
 *
 * On request success the dialog closes and the rows are replaced by a
 * persistent "Check your email" banner; the banner stays until the user
 * navigates away or refreshes the page (clicking the email link is the
 * intended forward path; reloading and starting over is the safety net).
 */
export function DangerZone() {
  const { user } = useAuth();
  const [dialogOpen, setDialogOpen] = useState(false);
  const [emailSent, setEmailSent] = useState(false);
  const [downloading, setDownloading] = useState(false);

  if (!user) return null;

  const handleDownload = async () => {
    if (downloading) return;
    setDownloading(true);
    try {
      const res = await fetchProfileExport();
      // Content-Disposition: attachment; filename="pushpull-export-<u>-<date>.json"
      // Parse the filename out of the header; fall back to a sensible default
      // if the header is missing (defensive — backend always sets it).
      const cd = (res.headers["content-disposition"] ?? "") as string;
      const match = cd.match(/filename="?([^";]+)"?/i);
      const filename =
        match?.[1] ??
        `pushpull-export-${user.username}-${new Date().toISOString().slice(0, 10)}.json`;

      const blob = res.data as Blob;
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      // Defer revoke so Chromium has a tick to read the blob URL.
      setTimeout(() => URL.revokeObjectURL(url), 0);
    } catch (err) {
      // 401 is handled by the global axios interceptor (redirect to login).
      // Anything else is opaque to the user — show a generic toast.
      if (!(axios.isAxiosError(err) && err.response?.status === 401)) {
        toast.error("Couldn't download your data. Please try again.");
      }
    } finally {
      setDownloading(false);
    }
  };

  if (emailSent) {
    return (
      <section
        className="settings-danger-zone"
        aria-labelledby="danger-zone-heading"
      >
        <h2 id="danger-zone-heading" className="settings-danger-zone-heading">
          Danger zone
        </h2>
        <div
          className="settings-danger-zone-banner"
          role="status"
          aria-live="polite"
        >
          <p className="settings-danger-zone-banner-title">
            Check your email
          </p>
          <p className="settings-danger-zone-banner-body">
            We sent a confirmation link to <strong>{user.email}</strong>. The
            link expires in 30 minutes — open it from this browser to confirm
            permanent deletion. If you change your mind, no action is needed:
            just ignore the email and your account stays intact.
          </p>
        </div>
      </section>
    );
  }

  return (
    <>
      <section
        className="settings-danger-zone"
        aria-labelledby="danger-zone-heading"
      >
        <h2 id="danger-zone-heading" className="settings-danger-zone-heading">
          Danger zone
        </h2>
        <div className="settings-danger-zone-row">
          <div className="settings-danger-zone-row-text">
            <p className="settings-danger-zone-row-title">
              Download a copy of my data
            </p>
            <p className="settings-danger-zone-row-body">
              JSON file containing your exercises, bundles, workouts,
              programs, and workout logs.{" "}
              <strong>Re-importing this file is not currently supported</strong>
              {" "}— keep it for your records only.
            </p>
          </div>
          <button
            type="button"
            className="btn-ghost"
            onClick={handleDownload}
            disabled={downloading}
          >
            {downloading ? "Preparing..." : "Download my data"}
          </button>
        </div>
        <div className="settings-danger-zone-row">
          <div className="settings-danger-zone-row-text">
            <p className="settings-danger-zone-row-title">
              Delete my account permanently
            </p>
            <p className="settings-danger-zone-row-body">
              Permanently removes your account, every asset you own, every
              workout log, and every social connection. This cannot be undone.
            </p>
          </div>
          <button
            type="button"
            className="btn-danger"
            onClick={() => setDialogOpen(true)}
          >
            Delete my account
          </button>
        </div>
      </section>

      {dialogOpen ? (
        <DeleteAccountDialog
          username={user.username}
          onClose={() => setDialogOpen(false)}
          onSent={() => {
            setDialogOpen(false);
            setEmailSent(true);
          }}
        />
      ) : null}
    </>
  );
}
