import Link from "next/link";

import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "About",
  description:
    "Push-Pull is built by athletes who believe serious training deserves serious tools — Git-style versioning, detailed logging, and a community to match.",
  alternates: { canonical: "/about" },
  openGraph: {
    title: "About | Push-Pull",
    description:
      "Built by athletes who believe serious training deserves serious tools.",
    url: "/about",
  },
  twitter: {
    title: "About | Push-Pull",
    description:
      "Built by athletes who believe serious training deserves serious tools.",
  },
};

const offerings = [
  "Set-by-set workout logging with support for standard sets, dropsets, clusters, rest-pause, and myoreps",
  "Git-style version control — every change is a commit, compare revisions, merge branches, squash history",
  "Fork any exercise, bundle, workout, or program and make it your own",
  "Block-based workout builder with nested blocks up to 10 levels deep and cross-parent drag-and-drop",
  "Progress stats, estimated 1RM tracking, muscle group heatmaps, and per-exercise progression charts",
  "Discover page with GitHub-style search syntax to find exercises, workouts, and programs from the community",
];

export default function AboutPage() {
  return (
    <>
      {/* Page Hero */}
      <section className="page-hero">
        <div className="page-hero-inner">
          <div className="page-eyebrow">About us</div>
          <h1 className="page-headline">BUILT BY<br />ATHLETES.</h1>
          <p className="page-sub">
            Push-Pull was built for people who take their training seriously — and want the tools to match.
          </p>
        </div>
      </section>

      {/* Content */}
      <section className="content-section">
        <div className="section-inner">
          <div className="about-section">
            <div className="about-block">
              <h2 className="about-block-title">Our Mission</h2>
              <p className="about-block-text">
                We built Push-Pull because every serious athlete deserves a proper system for their training — not just a note-taking app. We provide modern tools inspired by how developers manage code: Git-style version control, block-based program building, and detailed stats, so you can stay focused on your training.
              </p>
            </div>

            <div style={{ borderTop: "1px solid var(--border)", paddingTop: "64px" }}>
              <div className="about-block">
                <h2 className="about-block-title">What We Offer</h2>
                <div className="about-list">
                  {offerings.map((item) => (
                    <div key={item} className="about-list-item">
                      <span className="about-list-dot" />
                      <span>{item}</span>
                    </div>
                  ))}
                </div>
              </div>
            </div>

            <div style={{ borderTop: "1px solid var(--border)", paddingTop: "64px" }}>
              <div className="about-block">
                <h2 className="about-block-title">Get In Touch</h2>
                <p className="about-block-text">
                  Have questions, feedback, or want to partner with us? We&apos;d love to hear from you.
                </p>
                <a
                  href="mailto:info@push-pull.dev"
                  className="btn-primary"
                  style={{ display: "inline-flex", marginTop: "8px" }}
                >
                  info@push-pull.dev
                </a>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* CTA */}
      <section className="content-section-alt">
        <div className="section-inner" style={{ textAlign: "center" }}>
          <h2 className="section-headline" style={{ marginBottom: "16px" }}>Ready to get started?</h2>
          <p style={{ fontSize: "16px", color: "var(--text-muted)", marginBottom: "32px" }}>
            Join thousands of athletes already tracking their progress.
          </p>
          <div style={{ display: "flex", gap: "16px", justifyContent: "center", flexWrap: "wrap" }}>
            <Link href="/register" className="btn-primary btn-primary-lg">Create Free Account</Link>
            <Link href="/features" className="btn-outline">See Features</Link>
          </div>
        </div>
      </section>
    </>
  );
}
