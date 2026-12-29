import Link from "next/link";
import { BackLink } from "@/components/ui/BackLink";

export default function AuthLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <div className="auth-layout">
      <header className="auth-layout-header">
        <Link href="/" className="auth-layout-logo" aria-label="Push-Pull home">
          PUSH-<span className="auth-layout-logo-dot">PULL.</span>
        </Link>
      </header>
      <main
        id="main-content"
        tabIndex={-1}
        className="auth-layout-main"
      >
        {children}
      </main>
      <footer className="auth-layout-footer">
        <BackLink href="/" label="home page" />
      </footer>
    </div>
  );
}
