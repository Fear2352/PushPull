"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import {
  User as UserIcon,
  Lock,
  Palette,
  ChevronRight,
} from "lucide-react";

const LINKS = [
  { href: "/settings/profile", label: "Profile", icon: UserIcon },
  { href: "/settings/account", label: "Account", icon: Lock },
  { href: "/settings/appearance", label: "Appearance", icon: Palette },
] as const;

/**
 * Settings sub-nav (Profile / Account / Appearance). At ≤1200 px the
 * nav becomes a horizontal scroll-tabs row: hidden scrollbar + right-
 * edge mask fade (see `.settings-nav` CSS). A chevron button appears
 * when there's more content to the right; clicks scroll the nav into
 * view. MT-118 / Phase 39.2.
 */
export function SettingsNav() {
  const pathname = usePathname();
  const navRef = useRef<HTMLElement>(null);
  const [showChevron, setShowChevron] = useState(false);

  useEffect(() => {
    const el = navRef.current;
    if (!el) return;
    const update = () => {
      const maxScroll = el.scrollWidth - el.clientWidth;
      setShowChevron(maxScroll > 0 && el.scrollLeft < maxScroll - 1);
    };
    update();
    el.addEventListener("scroll", update);
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => {
      el.removeEventListener("scroll", update);
      ro.disconnect();
    };
  }, []);

  const scrollRight = () => {
    const el = navRef.current;
    if (!el) return;
    el.scrollBy({ left: 120, behavior: "smooth" });
  };

  return (
    <div className="settings-nav-wrap">
      <nav
        ref={navRef}
        className="settings-nav"
        aria-label="Settings sections"
      >
        {LINKS.map(({ href, label, icon: Icon }) => {
          const active = pathname === href;
          return (
            <Link
              key={href}
              href={href}
              className="settings-nav-link"
              data-active={active}
              aria-current={active ? "page" : undefined}
            >
              <Icon size={14} aria-hidden="true" />
              {label}
            </Link>
          );
        })}
      </nav>
      <button
        type="button"
        className="settings-nav-chevron"
        aria-hidden={!showChevron}
        tabIndex={showChevron ? 0 : -1}
        aria-label="Scroll settings nav right"
        onClick={scrollRight}
      >
        <ChevronRight size={16} aria-hidden="true" />
      </button>
    </div>
  );
}
