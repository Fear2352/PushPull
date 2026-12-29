import type { Metadata, Viewport } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import { QueryProvider } from "@/lib/providers/QueryProvider";
import { AuthProvider } from "@/lib/context/AuthContext";
import { Toaster } from "sonner";
import {
  RateLimitBanner,
  RateLimitToastNotifier,
} from "@/components/layout/RateLimitBanner";
import { RateLimitModal } from "@/components/layout/RateLimitModal";
import "./globals.css";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
};

export const metadata: Metadata = {
  title: {
    // Root title is the literal product name (MT-10). Per-page titles that
    // set their own `metadata.title` compose with the template below.
    default: "Push-Pull",
    template: "%s · Push-Pull",
  },
  description: "Version-controlled workouts.",
  metadataBase: new URL("https://push-pull.dev"),
  alternates: {
    canonical: "/",
  },
  robots: {
    index: true,
    follow: true,
  },
  openGraph: {
    type: "website",
    siteName: "Push-Pull",
    title: "Push-Pull — Git-Style Version Control for Workouts",
    description:
      "Create, share, fork, and version your workouts and programs. Built for serious athletes.",
    url: "/",
  },
  twitter: {
    card: "summary_large_image",
    title: "Push-Pull — Git-Style Version Control for Workouts",
    description:
      "Create, share, fork, and version your workouts and programs. Built for serious athletes.",
  },
  icons: {
    icon: "/icon.svg",
  },
};

// Inline script that runs before React hydrates. Reads the persisted theme
// preference from localStorage and applies it to <html> so the design tokens
// in globals.css resolve to the correct values on first paint. Without this,
// a light-mode user would briefly see the dark theme on every navigation.
const THEME_INIT_SCRIPT = `(function(){try{var t=localStorage.getItem('theme');if(t==='light'||t==='dark'){document.documentElement.setAttribute('data-theme',t);}else{document.documentElement.setAttribute('data-theme','dark');}}catch(e){document.documentElement.setAttribute('data-theme','dark');}})();`;

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_INIT_SCRIPT }} />
      </head>
      <body
        className={`${geistSans.variable} ${geistMono.variable} antialiased`}
      >
        <a href="#main-content" className="skip-link">
          Skip to main content
        </a>
        <QueryProvider>
          <AuthProvider>
            <RateLimitBanner />
            <div className="app-root">
              <div className="grain" />
              {children}
            </div>
            <RateLimitModal />
            <RateLimitToastNotifier />
          </AuthProvider>
        </QueryProvider>
        <Toaster
          position="bottom-right"
          toastOptions={{
            style: {
              background: "var(--surface-2)",
              border: "1px solid var(--border-2)",
              color: "var(--text)",
            },
          }}
        />
      </body>
    </html>
  );
}
