import { redirect } from "next/navigation";

/**
 * `/settings` is just an entry point — it has no content of its own. The
 * actual settings live under `/settings/profile`, `/settings/account`, and
 * `/settings/appearance`. Hitting the bare path bounces the user to the
 * profile sub-page, matching the behavior described in the architecture
 * doc Settings section.
 *
 * `redirect()` is the App Router idiom for a server-side redirect. It
 * returns a `307 Temporary Redirect` so search engines and the browser
 * back button do not get confused.
 */
export default function SettingsPage(): never {
  redirect("/settings/profile");
}
