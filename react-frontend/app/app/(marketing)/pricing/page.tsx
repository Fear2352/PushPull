import Link from "next/link";

import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Pricing",
  description:
    "Push-Pull is currently completely free. Create an account and start logging.",
  alternates: { canonical: "/pricing" },
  openGraph: {
    title: "Pricing | Push-Pull",
    description:
      "Push-Pull is currently completely free. Create an account and start logging.",
    url: "/pricing",
  },
  twitter: {
    title: "Pricing | Push-Pull",
    description:
      "Push-Pull is currently completely free. Create an account and start logging.",
  },
};

const plan = {
  name: "Free",
  desc: "Everything you need to train",
  price: "Free",
  features: [
    "Unlimited workout logging",
    "Exercise, bundle & workout creation",
    "All exercise types (dropsets, clusters, etc.)",
    "Fork & share programs",
    "Full commit history, diffs & merges",
    "Progress stats & muscle heatmaps",
  ],
};

export default function PricingPage() {
  return (
    <>
      {/* Page Hero */}
      <section className="page-hero">
        <div className="page-hero-inner">
          <div className="page-eyebrow">Pricing</div>
          <h1 className="page-headline">SIMPLE,<br />TRANSPARENT.</h1>
          <p className="page-sub">
            Push-Pull is currently completely free. Create an account and start logging.
          </p>
        </div>
      </section>

      {/* Pricing Grid */}
      <section className="content-section">
        <div className="section-inner">
          <div className="pricing-grid">
            <div className="pricing-card">
              <div>
                <div className="pricing-name">{plan.name}</div>
                <div className="pricing-desc" style={{ marginTop: "4px" }}>{plan.desc}</div>
              </div>

              <div className="pricing-price-row">
                <span className="pricing-price">{plan.price}</span>
              </div>

              <div className="pricing-features">
                {plan.features.map((f) => (
                  <div key={f} className="pricing-feature">
                    <div className="pricing-check">✓</div>
                    {f}
                  </div>
                ))}
              </div>

              <Link
                href="/register"
                className="btn-primary"
                style={{ justifyContent: "center" }}
              >
                Create Free Account
              </Link>
            </div>
          </div>

          <div style={{ textAlign: "center", marginTop: "64px", padding: "40px", background: "var(--surface)", borderRadius: "var(--radius-lg)", border: "1px solid var(--border-2)" }}>
            <p style={{ fontSize: "14px", color: "var(--text-muted)" }}>
              Have questions? Reach us at{" "}
              <a href="mailto:info@push-pull.dev" style={{ color: "var(--accent)" }}>info@push-pull.dev</a>
            </p>
          </div>
        </div>
      </section>
    </>
  );
}
