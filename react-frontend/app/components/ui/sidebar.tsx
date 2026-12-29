"use client";

import * as React from "react";
import { usePathname } from "next/navigation";
import { Tooltip } from "radix-ui";
import { Menu, X } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * Sidebar primitive for the PushPull authenticated app shell.
 *
 * This is a hand-rolled minimal implementation in the spirit of shadcn/ui's
 * Sidebar component. Two orthogonal modes:
 *   - **Desktop**: collapsible to an icon-only "rail" mode, hover tooltips
 *     when collapsed (driven by `collapsed`).
 *   - **Mobile (≤768px)**: hidden by default, slides in as an overlay drawer
 *     with backdrop when `mobileOpen` is true. Phase 22.1.
 *
 * State is held in a React context so that nested items (menu buttons,
 * group dividers, the collapse trigger, the mobile trigger) can read the
 * current state without prop-drilling. Persistence of the desktop collapse
 * state to `localStorage` lives in `<SidebarProvider>` so the app reads the
 * same key on every mount. The mobile-open flag is intentionally ephemeral
 * — it always starts closed on each page load.
 */

const STORAGE_KEY = "sidebar-collapsed";

interface SidebarContextValue {
  collapsed: boolean;
  setCollapsed: (next: boolean) => void;
  toggle: () => void;
  /** True after the first client render. Used to avoid SSR/CSR class flips. */
  hydrated: boolean;
  /** Mobile drawer open state. Independent of `collapsed`. */
  mobileOpen: boolean;
  openMobile: () => void;
  closeMobile: () => void;
  toggleMobile: () => void;
}

const SidebarContext = React.createContext<SidebarContextValue | null>(null);

export function useSidebar(): SidebarContextValue {
  const ctx = React.useContext(SidebarContext);
  if (ctx === null) {
    throw new Error("useSidebar must be used within a <SidebarProvider>");
  }
  return ctx;
}

export function SidebarProvider({
  children,
  defaultCollapsed = false,
}: {
  children: React.ReactNode;
  defaultCollapsed?: boolean;
}) {
  const [collapsed, setCollapsedState] = React.useState<boolean>(defaultCollapsed);
  const [hydrated, setHydrated] = React.useState(false);
  const [mobileOpen, setMobileOpen] = React.useState(false);
  const pathname = usePathname();
  const lastPathRef = React.useRef(pathname);

  // Restore collapse state from localStorage on first mount only.
  React.useEffect(() => {
    try {
      const stored = window.localStorage.getItem(STORAGE_KEY);
      if (stored === "1") setCollapsedState(true);
      else if (stored === "0") setCollapsedState(false);
    } catch {
      // localStorage may be unavailable in private mode — fall back to default.
    }
    setHydrated(true);
  }, []);

  const setCollapsed = React.useCallback((next: boolean) => {
    setCollapsedState(next);
    try {
      window.localStorage.setItem(STORAGE_KEY, next ? "1" : "0");
    } catch {
      // ignore persistence failure — in-memory state still updates.
    }
  }, []);

  const toggle = React.useCallback(() => {
    setCollapsedState((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem(STORAGE_KEY, next ? "1" : "0");
      } catch {
        // ignore
      }
      return next;
    });
  }, []);

  const openMobile = React.useCallback(() => setMobileOpen(true), []);
  const closeMobile = React.useCallback(() => setMobileOpen(false), []);
  const toggleMobile = React.useCallback(() => setMobileOpen((prev) => !prev), []);

  // Auto-close the mobile drawer when the user navigates to a new route.
  // The pathname change is the canonical "navigation happened" signal — using
  // it instead of an onClick on every link means the close logic stays at the
  // provider level and works for any future link added inside the sidebar.
  React.useEffect(() => {
    if (pathname !== lastPathRef.current) {
      lastPathRef.current = pathname;
      setMobileOpen(false);
    }
  }, [pathname]);

  // Body scroll lock + Escape-to-close while the mobile drawer is open.
  React.useEffect(() => {
    if (!mobileOpen) return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") setMobileOpen(false);
    }
    window.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener("keydown", onKey);
    };
  }, [mobileOpen]);

  const value = React.useMemo<SidebarContextValue>(
    () => ({
      collapsed,
      setCollapsed,
      toggle,
      hydrated,
      mobileOpen,
      openMobile,
      closeMobile,
      toggleMobile,
    }),
    [collapsed, setCollapsed, toggle, hydrated, mobileOpen, openMobile, closeMobile, toggleMobile]
  );

  return (
    <SidebarContext.Provider value={value}>
      <Tooltip.Provider delayDuration={150} skipDelayDuration={300}>
        {children}
      </Tooltip.Provider>
    </SidebarContext.Provider>
  );
}

export function Sidebar({
  className,
  children,
  ...props
}: React.HTMLAttributes<HTMLElement>) {
  const { collapsed, mobileOpen, closeMobile } = useSidebar();
  return (
    <>
      {/* Backdrop is rendered alongside the sidebar so a single component
          captures both the drawer and its dismiss surface. Pointer events
          and visibility are gated entirely from CSS — the element is always
          in the tree so the fade-out transition runs on close. */}
      <div
        className="app-sidebar-backdrop"
        data-mobile-open={mobileOpen ? "true" : "false"}
        aria-hidden="true"
        onClick={closeMobile}
      />
      <aside
        data-collapsed={collapsed ? "true" : "false"}
        data-mobile-open={mobileOpen ? "true" : "false"}
        className={cn("app-sidebar", className)}
        aria-label="Primary"
        {...props}
      >
        {children}
      </aside>
    </>
  );
}

export function SidebarHeader({
  className,
  ...props
}: React.HTMLAttributes<HTMLDivElement>) {
  return <div className={cn("app-sidebar-header", className)} {...props} />;
}

export function SidebarContent({
  className,
  ...props
}: React.HTMLAttributes<HTMLDivElement>) {
  return <div className={cn("app-sidebar-content", className)} {...props} />;
}

export function SidebarFooter({
  className,
  ...props
}: React.HTMLAttributes<HTMLDivElement>) {
  return <div className={cn("app-sidebar-footer", className)} {...props} />;
}

export function SidebarGroup({
  className,
  ...props
}: React.HTMLAttributes<HTMLDivElement>) {
  return <div className={cn("app-sidebar-group", className)} {...props} />;
}

export function SidebarGroupLabel({
  className,
  children,
  ...props
}: React.HTMLAttributes<HTMLDivElement>) {
  const { collapsed } = useSidebar();
  return (
    <div
      className={cn("app-sidebar-group-label", className)}
      // When collapsed, the label collapses to a thin horizontal rule via CSS.
      aria-hidden={collapsed ? "true" : undefined}
      {...props}
    >
      <span>{children}</span>
    </div>
  );
}

export function SidebarMenu({
  className,
  ...props
}: React.HTMLAttributes<HTMLUListElement>) {
  return <ul className={cn("app-sidebar-menu", className)} {...props} />;
}

export function SidebarMenuItem({
  className,
  ...props
}: React.HTMLAttributes<HTMLLIElement>) {
  return <li className={cn("app-sidebar-menu-item", className)} {...props} />;
}

interface SidebarMenuButtonProps
  extends Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, "children"> {
  /** Visible label, also used as tooltip when collapsed. */
  label: string;
  /** Optional icon to the left of the label. */
  icon?: React.ReactNode;
  /** Optional badge content (e.g. draft count). Hidden when falsy. */
  badge?: React.ReactNode;
  /** Active highlight state. */
  active?: boolean;
  /** Render as a child element (e.g. Next.js Link). */
  asChild?: boolean;
  children?: React.ReactNode;
}

/**
 * Renders a sidebar entry. When the sidebar is collapsed, the label is
 * visually hidden and a tooltip appears on hover/focus showing the same text
 * for accessibility. The badge stays visible in both modes — it shrinks to a
 * dot in collapsed mode via CSS.
 */
export const SidebarMenuButton = React.forwardRef<
  HTMLButtonElement,
  SidebarMenuButtonProps
>(function SidebarMenuButton(
  { label, icon, badge, active, asChild, className, children, ...props },
  ref
) {
  const { collapsed, hydrated } = useSidebar();

  const inner = (
    <>
      {icon ? <span className="app-sidebar-item-icon" aria-hidden="true">{icon}</span> : null}
      <span className="app-sidebar-item-label">{label}</span>
      {badge ? <span className="app-sidebar-item-badge">{badge}</span> : null}
    </>
  );

  // When `asChild`, we render the child element (typically a Next Link) and
  // inject our class + content. The child must be a single React element.
  if (asChild) {
    const child = React.Children.only(children) as React.ReactElement<{
      className?: string;
      children?: React.ReactNode;
    }>;
    const merged = React.cloneElement(child, {
      className: cn(
        "app-sidebar-item",
        active && "app-sidebar-item-active",
        child.props.className,
        className
      ),
      children: inner,
    });
    if (collapsed && hydrated) {
      return (
        <Tooltip.Root>
          <Tooltip.Trigger asChild>{merged}</Tooltip.Trigger>
          <Tooltip.Portal>
            <Tooltip.Content
              side="right"
              sideOffset={8}
              className="app-sidebar-tooltip"
            >
              {label}
              <Tooltip.Arrow className="app-sidebar-tooltip-arrow" />
            </Tooltip.Content>
          </Tooltip.Portal>
        </Tooltip.Root>
      );
    }
    return merged;
  }

  const button = (
    <button
      ref={ref}
      type="button"
      data-active={active ? "true" : undefined}
      className={cn(
        "app-sidebar-item",
        active && "app-sidebar-item-active",
        className
      )}
      {...props}
    >
      {inner}
    </button>
  );

  if (collapsed && hydrated) {
    return (
      <Tooltip.Root>
        <Tooltip.Trigger asChild>{button}</Tooltip.Trigger>
        <Tooltip.Portal>
          <Tooltip.Content
            side="right"
            sideOffset={8}
            className="app-sidebar-tooltip"
          >
            {label}
            <Tooltip.Arrow className="app-sidebar-tooltip-arrow" />
          </Tooltip.Content>
        </Tooltip.Portal>
      </Tooltip.Root>
    );
  }

  return button;
});

/**
 * Renders an icon-only button shown in both expanded and collapsed modes,
 * used for the sidebar footer (theme toggle, settings) and the collapse trigger.
 *
 * When `asChild` is set, the single child element (e.g. a Next.js `Link`)
 * becomes the tooltip trigger — used for the collapsed-state profile icon so
 * middle-click / new-tab open / right-click-copy-link semantics are preserved.
 */
export const SidebarIconButton = React.forwardRef<
  HTMLButtonElement,
  React.ButtonHTMLAttributes<HTMLButtonElement> & {
    label: string;
    asChild?: boolean;
  }
>(function SidebarIconButton(
  { label, className, children, asChild, ...props },
  ref
) {
  const child = asChild
    ? (React.Children.only(children) as React.ReactElement<{
        className?: string;
        "aria-label"?: string;
      }>)
    : null;
  const trigger = child ? (
    React.cloneElement(child, {
      className: cn("app-sidebar-icon-btn", child.props.className, className),
      "aria-label": label,
    })
  ) : (
    <button
      ref={ref}
      type="button"
      className={cn("app-sidebar-icon-btn", className)}
      aria-label={label}
      {...props}
    >
      {children}
    </button>
  );
  return (
    <Tooltip.Root>
      <Tooltip.Trigger asChild>{trigger}</Tooltip.Trigger>
      <Tooltip.Portal>
        <Tooltip.Content
          side="top"
          sideOffset={6}
          className="app-sidebar-tooltip"
        >
          {label}
          <Tooltip.Arrow className="app-sidebar-tooltip-arrow" />
        </Tooltip.Content>
      </Tooltip.Portal>
    </Tooltip.Root>
  );
});

/**
 * Collapse/expand toggle. Anchored to the sidebar's right edge so it remains
 * reachable in either mode. Persists state via `useSidebar`.
 */
export function SidebarTrigger({
  className,
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement>) {
  const { collapsed, toggle } = useSidebar();
  return (
    <button
      type="button"
      onClick={toggle}
      aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
      aria-pressed={collapsed}
      className={cn("app-sidebar-trigger", className)}
      {...props}
    />
  );
}

/**
 * Hamburger button rendered in the topbar on mobile widths. Hidden via CSS
 * on desktop. Opens the sidebar drawer.
 */
export function SidebarMobileTrigger({
  className,
  ...props
}: Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, "children">) {
  const { mobileOpen, openMobile } = useSidebar();
  return (
    <button
      type="button"
      onClick={openMobile}
      aria-label="Open navigation menu"
      aria-expanded={mobileOpen}
      aria-controls="app-sidebar-drawer"
      className={cn("app-sidebar-mobile-trigger", className)}
      {...props}
    >
      <Menu size={20} aria-hidden="true" />
    </button>
  );
}

/**
 * Close button rendered inside the sidebar header on mobile widths. Hidden
 * via CSS on desktop. The desktop collapse trigger remains in its own slot.
 */
export function SidebarMobileClose({
  className,
  ...props
}: Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, "children">) {
  const { closeMobile } = useSidebar();
  return (
    <button
      type="button"
      onClick={closeMobile}
      aria-label="Close navigation menu"
      className={cn("app-sidebar-mobile-close", className)}
      {...props}
    >
      <X size={18} aria-hidden="true" />
    </button>
  );
}
