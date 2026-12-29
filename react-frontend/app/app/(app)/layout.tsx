import { RequireAuth } from "@/components/auth/RequireAuth";
import { AppSidebar } from "@/components/layout/AppSidebar";
import { ContentTopBar } from "@/components/layout/ContentTopBar";
import { RouteChangeFocus } from "@/components/layout/RouteChangeFocus";
import { SidebarProvider } from "@/components/ui/sidebar";

/**
 * Authenticated app shell. Wraps every `(app)` route in:
 *   1. RequireAuth — verified-user gate (Phase 3)
 *   2. SidebarProvider — collapse state + tooltip provider
 *   3. AppSidebar + ContentTopBar — chrome
 *   4. <main> — page content
 *
 * Server component shell so per-route pages can opt into client behavior
 * individually. The sidebar and top bar are themselves client components.
 */
export default function AppLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <RequireAuth>
      <SidebarProvider>
        <RouteChangeFocus />
        <div className="app-shell">
          <AppSidebar />
          <div className="app-shell-main">
            <ContentTopBar />
            <main
              id="main-content"
              tabIndex={-1}
              className="app-shell-content"
            >
              {children}
            </main>
          </div>
        </div>
      </SidebarProvider>
    </RequireAuth>
  );
}
