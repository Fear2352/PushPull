import Link from "next/link";

export function AppFooter() {
  return (
    <footer className="app-footer">
      <div className="app-footer-inner">
        <div className="footer-brand">
          <div className="footer-logo">
            PUSH<span style={{ color: "var(--accent)" }}>-PULL.</span>
          </div>
          <p className="footer-tagline">
            Version control for your training. Build, share, and evolve.
          </p>
        </div>

        <div className="footer-col">
          <div className="footer-col-title">Product</div>
          <Link href="/features" className="footer-link">Features</Link>
          <Link href="/pricing" className="footer-link">Pricing</Link>
        </div>

        <div className="footer-col">
          <div className="footer-col-title">Company</div>
          <Link href="/about" className="footer-link">About Us</Link>
          <a href="mailto:info@push-pull.dev" className="footer-link">Contact</a>
        </div>

        <div className="footer-col">
          <div className="footer-col-title">Account</div>
          <Link href="/login" className="footer-link">Log in</Link>
          <Link href="/register" className="footer-link">Register</Link>
        </div>
      </div>

      <div className="footer-bottom">
        <p className="footer-copy">© {new Date().getFullYear()} Push-Pull. Train with purpose.</p>
        <div style={{ display: "flex", gap: "24px" }}>
          <Link href="/terms" className="footer-copy">Terms</Link>
        </div>
      </div>
    </footer>
  );
}
