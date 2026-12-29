import type { ReactNode } from "react";
import { SettingsNav } from "@/components/settings/SettingsNav";

/**
 * Settings sub-shell. Provides a left-side nav (Profile / Account /
 * Appearance) that the three sub-pages share. The active link is
 * highlighted by the client `SettingsNav` component using `usePathname`.
 *
 * The page header lives inside each sub-page so the nav can stay slim.
 */
export default function SettingsLayout({ children }: { children: ReactNode }) {
  return (
    <div className="settings-shell">
      <SettingsNav />
      <section className="settings-content">{children}</section>
    </div>
  );
}
