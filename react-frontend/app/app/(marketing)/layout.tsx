import { MarketingNavbar } from "@/components/layout/MarketingNavbar";
import { AppFooter } from "@/components/layout/AppFooter";
import { AccountDeletedToast } from "@/components/marketing/AccountDeletedToast";

export default function MarketingLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <>
      <noscript>
        <p
          style={{
            padding: "16px",
            background: "#111",
            color: "#f0f0f0",
            textAlign: "center",
            fontFamily: "system-ui, sans-serif",
            margin: 0,
          }}
        >
          Push-Pull requires JavaScript to run. Please enable JavaScript in
          your browser.
        </p>
      </noscript>
      <MarketingNavbar />
      <main id="main-content" tabIndex={-1}>
        {children}
      </main>
      <AppFooter />
      <AccountDeletedToast />
    </>
  );
}
