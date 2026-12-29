"use client";

import * as React from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  AtSign,
  BookMarked,
  Calendar,
  ClipboardList,
  Compass,
  Dumbbell,
  Folder,
  LayoutDashboard,
  LineChart,
  LogOut,
  Moon,
  Newspaper,
  Settings,
  Star,
  Sun,
} from "lucide-react";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarIconButton,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarMobileClose,
  SidebarTrigger,
  useSidebar,
} from "@/components/ui/sidebar";
import { useAuth } from "@/lib/context/AuthContext";
import { useTheme } from "@/lib/hooks/useTheme";
import { useDraftCounts } from "@/lib/hooks/useDraftCounts";
import { toast } from "sonner";

/**
 * The authenticated app sidebar. Single source of truth for primary
 * navigation when the user is logged in. Items group into Training,
 * Community, and Library sections per the architecture doc.
 *
 * The Workspace and Log badges are wired to placeholder zero counts
 * here — Phase 5 wires them to live IndexedDB counts.
 */
type NavItem = {
  href: string;
  label: string;
  icon: React.ReactNode;
  badge?: React.ReactNode;
};

const TRAINING: NavItem[] = [
  { href: "/schedule", label: "Schedule", icon: <Calendar size={18} /> },
  { href: "/log", label: "Log", icon: <ClipboardList size={18} /> },
  { href: "/stats", label: "Stats", icon: <LineChart size={18} /> },
  { href: "/active-programs", label: "Active Programs", icon: <Dumbbell size={18} /> },
];

const COMMUNITY: NavItem[] = [
  { href: "/feed", label: "Feed", icon: <Newspaper size={18} /> },
  { href: "/discover", label: "Discover", icon: <Compass size={18} /> },
];

const LIBRARY: NavItem[] = [
  { href: "/workspace", label: "Workspace", icon: <Folder size={18} /> },
  { href: "/library", label: "Repos", icon: <BookMarked size={18} /> },
  { href: "/starred", label: "Starred", icon: <Star size={18} /> },
];

function isActive(pathname: string, href: string): boolean {
  if (href === "/dashboard") return pathname === "/dashboard";
  if (href === "/library") {
    return pathname === "/library" || pathname.startsWith("/library/");
  }
  return pathname === href || pathname.startsWith(`${href}/`);
}

interface AppSidebarProps {
  /**
   * Optional override for the IDB-derived badge counts. Defaults to live
   * counts from `useDraftCounts()`. Tests pass explicit values; production
   * code never sets these.
   */
  workspaceBadge?: number;
  logBadge?: number;
}

export function AppSidebar({ workspaceBadge, logBadge }: AppSidebarProps = {}) {
  const pathname = usePathname() ?? "";
  const router = useRouter();
  const { user, logout } = useAuth();
  const { theme, toggle: toggleTheme } = useTheme();
  const { collapsed } = useSidebar();
  const liveCounts = useDraftCounts();
  const workspaceCount = workspaceBadge ?? liveCounts.workspace;
  const logCount = logBadge ?? liveCounts.log;

  const handleLogout = React.useCallback(async () => {
    await logout();
    router.replace("/login");
  }, [logout, router]);

  const renderItem = (item: NavItem) => (
    <SidebarMenuItem key={item.href}>
      <SidebarMenuButton
        asChild
        label={item.label}
        icon={item.icon}
        badge={item.badge}
        active={isActive(pathname, item.href)}
      >
        <Link href={item.href} />
      </SidebarMenuButton>
    </SidebarMenuItem>
  );

  // Annotate the badge-bearing items at render time so the live count
  // changes flow through without re-defining the whole nav array.
  const libraryWithBadges: NavItem[] = LIBRARY.map((item) =>
    item.href === "/workspace" && workspaceCount > 0
      ? { ...item, badge: workspaceCount }
      : item
  );
  const trainingWithBadges: NavItem[] = TRAINING.map((item) =>
    item.href === "/log" && logCount > 0 ? { ...item, badge: logCount } : item
  );

  return (
    <Sidebar id="app-sidebar-drawer">
      <SidebarHeader>
        <Link
          href="/dashboard"
          className="app-sidebar-logo"
          aria-label="Push-Pull dashboard"
        >
          <span className="app-sidebar-logo-mark" aria-hidden="true">
            P
          </span>
          <span className="nav-logo app-sidebar-logo-wordmark">
            PUSH<span className="nav-logo-dot">-PULL.</span>
          </span>
        </Link>
        <SidebarTrigger />
        <SidebarMobileClose />
      </SidebarHeader>

      <SidebarContent>
        <SidebarGroup>
          <SidebarMenu>
            <SidebarMenuItem>
              <SidebarMenuButton
                asChild
                label="Dashboard"
                icon={<LayoutDashboard size={18} />}
                active={isActive(pathname, "/dashboard")}
              >
                <Link href="/dashboard" />
              </SidebarMenuButton>
            </SidebarMenuItem>
          </SidebarMenu>
        </SidebarGroup>

        <SidebarGroup>
          <SidebarGroupLabel>Training</SidebarGroupLabel>
          <SidebarMenu>{trainingWithBadges.map(renderItem)}</SidebarMenu>
        </SidebarGroup>

        <SidebarGroup>
          <SidebarGroupLabel>Community</SidebarGroupLabel>
          <SidebarMenu>{COMMUNITY.map(renderItem)}</SidebarMenu>
        </SidebarGroup>

        <SidebarGroup>
          <SidebarGroupLabel>Library</SidebarGroupLabel>
          <SidebarMenu>{libraryWithBadges.map(renderItem)}</SidebarMenu>
        </SidebarGroup>
      </SidebarContent>

      <SidebarFooter>
        {user && !collapsed ? (
          <Link
            href={`/users/${user.username}`}
            className="app-sidebar-username"
            title={user.username}
          >
            @{user.username}
          </Link>
        ) : null}
        {user && collapsed ? (
          <SidebarIconButton asChild label="Profile">
            <Link href={`/users/${user.username}`}>
              <AtSign size={16} />
            </Link>
          </SidebarIconButton>
        ) : null}
        <SidebarIconButton
          label={
            theme === "dark" ? "Switch to light mode" : "Switch to dark mode"
          }
          onClick={toggleTheme}
        >
          {theme === "light" ? <Sun size={16} /> : <Moon size={16} />}
        </SidebarIconButton>
        <SidebarIconButton
          label="Settings"
          onClick={() => router.push("/settings")}
        >
          <Settings size={16} />
        </SidebarIconButton>
        <SidebarIconButton
          label="Log out"
          onClick={() => {
            void (async () => {
              try {
                await handleLogout();
              } catch {
                toast.error("Logout failed");
              }
            })();
          }}
        >
          <LogOut size={16} />
        </SidebarIconButton>
      </SidebarFooter>
    </Sidebar>
  );
}
