"use client";

import { useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Menu, Moon, Sun, X } from "lucide-react";
import { useAuth } from "@/lib/context/AuthContext";
import { useTheme } from "@/lib/hooks/useTheme";

const navLinks = [
  { href: "/", label: "Home" },
  { href: "/features", label: "Features" },
  { href: "/pricing", label: "Pricing" },
  { href: "/about", label: "About" },
];

/**
 * Top navbar shown on the public marketing pages. Displays login/register
 * buttons when no user is signed in, or a "Go to Dashboard" button + profile
 * avatar when there is an active session. The first paint always uses the
 * unauthenticated layout — once the AuthContext finishes its session
 * restoration call (`loading === false`), the buttons swap. This avoids both
 * a hydration mismatch and a flash of "logged-in" UI for guests.
 */
export function MarketingNavbar() {
  const pathname = usePathname();
  const { user, loading } = useAuth();
  const { theme, toggle: toggleTheme } = useTheme();
  const [mobileOpen, setMobileOpen] = useState(false);
  const close = () => setMobileOpen(false);
  const themeToggleLabel =
    theme === "dark" ? "Switch to light mode" : "Switch to dark mode";

  // Initial of the username for the avatar circle. Defensive against missing
  // username so the navbar never crashes the public marketing pages.
  const initial = user?.username?.[0]?.toUpperCase() ?? "?";
  const showAuthed = !loading && user !== null;

  return (
    <>
      <nav className="app-nav">
        <div className="app-nav-inner">
          <Link href="/" className="nav-logo" onClick={close}>
            PUSH<span className="nav-logo-dot">-PULL.</span>
          </Link>

          {/* Desktop links */}
          <div className="app-nav-links">
            {navLinks.map(({ href, label }) => (
              <Link
                key={href}
                href={href}
                className={`app-nav-link ${pathname === href ? "app-nav-link-active" : ""}`}
              >
                {label}
              </Link>
            ))}
          </div>

          {/* Desktop actions */}
          <div className="app-nav-actions">
            <button
              type="button"
              className="nav-theme-toggle"
              aria-label={themeToggleLabel}
              title={themeToggleLabel}
              onClick={toggleTheme}
            >
              {theme === "light" ? <Sun size={16} /> : <Moon size={16} />}
            </button>
            {showAuthed ? (
              <>
                <Link href="/dashboard" className="btn-primary">
                  Go to Dashboard
                </Link>
                <Link
                  href={`/users/${user!.username}`}
                  className="nav-avatar"
                  aria-label={`Go to @${user!.username}'s profile`}
                  title={`@${user!.username}`}
                >
                  {initial}
                </Link>
              </>
            ) : (
              <>
                <Link href="/login" className="nav-login-btn">
                  Log in
                </Link>
                <Link href="/register" className="btn-primary">
                  Start Free
                </Link>
              </>
            )}
          </div>

          {/* Mobile hamburger */}
          <button
            type="button"
            className="nav-mobile-btn"
            onClick={() => setMobileOpen(!mobileOpen)}
            aria-label={mobileOpen ? "Close menu" : "Open menu"}
            style={{ marginLeft: "auto" }}
          >
            {mobileOpen ? <X size={20} /> : <Menu size={20} />}
          </button>
        </div>
      </nav>

      {/* Mobile menu */}
      {mobileOpen && (
        <div className="nav-mobile-menu">
          {navLinks.map(({ href, label }) => (
            <Link
              key={href}
              href={href}
              onClick={close}
              className={`nav-mobile-link ${pathname === href ? "nav-mobile-link-active" : ""}`}
            >
              {label}
            </Link>
          ))}
          <div style={{ marginTop: "8px", display: "flex", flexDirection: "column", gap: "8px" }}>
            <button
              type="button"
              className="btn-outline"
              style={{ justifyContent: "center" }}
              aria-label={themeToggleLabel}
              onClick={() => {
                toggleTheme();
                close();
              }}
            >
              {theme === "light" ? <Sun size={16} /> : <Moon size={16} />}
              {themeToggleLabel}
            </button>
            {showAuthed ? (
              <>
                <Link
                  href="/dashboard"
                  onClick={close}
                  className="btn-primary"
                  style={{ justifyContent: "center" }}
                >
                  Go to Dashboard
                </Link>
                <Link
                  href={`/users/${user!.username}`}
                  onClick={close}
                  className="btn-outline"
                  style={{ justifyContent: "center" }}
                >
                  @{user!.username}
                </Link>
              </>
            ) : (
              <>
                <Link
                  href="/login"
                  onClick={close}
                  className="btn-outline"
                  style={{ justifyContent: "center" }}
                >
                  Log in
                </Link>
                <Link
                  href="/register"
                  onClick={close}
                  className="btn-primary"
                  style={{ justifyContent: "center" }}
                >
                  Start Free
                </Link>
              </>
            )}
          </div>
        </div>
      )}
    </>
  );
}
