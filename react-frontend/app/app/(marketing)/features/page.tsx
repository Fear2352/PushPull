import Link from "next/link";

import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Features",
  description:
    "Version-controlled workout plans, detailed logging, block-based program builder, progress stats, and a community of serious lifters.",
  alternates: { canonical: "/features" },
  openGraph: {
    title: "Features | Push-Pull",
    description:
      "Version-controlled workout plans, detailed logging, block-based program builder, progress stats, and a community of serious lifters.",
    url: "/features",
  },
  twitter: {
    title: "Features | Push-Pull",
    description:
      "Version-controlled workout plans, detailed logging, block-based program builder, and progress stats.",
  },
};

const features = [
  {
    icon: "🔄",
    name: "Git-Style Version Control",
    desc: "Every change to an exercise, bundle, workout, or program is a commit. View the full DAG, compare any two versions side-by-side, merge branches, and squash history.",
    details: ["Commit history & DAG graph", "Two-column diffs", "Merge & squash"],
  },
  {
    icon: "📋",
    name: "Fork & Share",
    desc: "Fork any public exercise, bundle, workout, or program and make it your own. Your fork maintains a link to the original — contribute back or diverge completely.",
    details: ["One-click forking", "Fork badge & origin link", "Public, unlisted, or private"],
  },
  {
    icon: "🏗️",
    name: "Block-Based Workout Builder",
    desc: "Build workouts with nested blocks up to 10 levels deep. Drag exercises and blocks freely across parents with full cross-parent drag-and-drop.",
    details: ["Nested block tree", "Cross-parent drag", "Interleaved ordering"],
  },
  {
    icon: "📅",
    name: "Program Day Builder",
    desc: "Schedule workouts across days with rest-day toggles and per-exercise modifiers. Adjust sets, reps, and rest times for each day in the program.",
    details: ["Day-level reorder", "Rest-day toggle", "Per-item modifiers"],
  },
  {
    icon: "📝",
    name: "Set-by-Set Logging",
    desc: "Log every set in real time: standard sets, dropsets, clusters, rest-pause, and myoreps. Multiple concurrent sessions supported with auto-saving drafts.",
    details: ["All exercise types", "Real-time entry", "Auto-save to device"],
  },
  {
    icon: "📊",
    name: "Progress Stats & Heatmaps",
    desc: "Volume tracking, estimated 1RM progression, muscle group heatmaps, and per-exercise charts. Weighted by muscle engagement: primary, secondary, stabilizer.",
    details: ["Muscle heatmaps", "1RM progression", "Volume trends"],
  },
  {
    icon: "🔍",
    name: "Discover & Search",
    desc: "GitHub-style search syntax to find exercises, bundles, workouts, and programs. Filter by type, muscle, user, date range, and more. Star your favorites.",
    details: ["Token-aware search", "Infinite scroll", "Star & follow"],
  },
  {
    icon: "🏷️",
    name: "Exercise Bundles",
    desc: "Group exercises into reusable bundles — supersets, circuits, or any logical grouping. Bundles are versioned and forkable just like individual exercises.",
    details: ["Reusable groupings", "Versioned bundles", "Fork & customize"],
  },
];

const webAppJsonLd = {
  "@context": "https://schema.org",
  "@type": "WebApplication",
  name: "Push-Pull",
  url: "https://push-pull.dev",
  applicationCategory: "HealthApplication",
  operatingSystem: "Web",
  description:
    "Git-style version control for workouts — plan sharing, detailed logging, versioning, and progress stats.",
  offers: {
    "@type": "Offer",
    price: "0",
    priceCurrency: "USD",
    description: "Free. No payment required.",
  },
};

export default function FeaturesPage() {
  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(webAppJsonLd) }}
      />
      {/* Page Hero */}
      <section className="page-hero">
        <div className="page-hero-inner">
          <div className="page-eyebrow">What you get</div>
          <h1 className="page-headline">FEATURES BUILT<br />FOR ATHLETES.</h1>
          <p className="page-sub">
            Version control, block-based builders, set-by-set logging, progress stats, and a community — everything serious athletes need in one platform.
          </p>
        </div>
      </section>

      {/* Features Grid */}
      <section className="content-section">
        <div className="section-inner">
          <div className="feat-grid">
            {features.map((f) => (
              <div key={f.name} className="feat-card">
                <div className="feat-card-icon" aria-hidden="true">{f.icon}</div>
                <div>
                  <h2 className="feat-card-title">{f.name}</h2>
                </div>
                <p className="feat-card-desc">{f.desc}</p>
                <div className="feat-card-details">
                  {f.details.map((d) => (
                    <div key={d} className="feat-card-detail">{d}</div>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* CTA */}
      <section className="content-section-alt">
        <div className="section-inner" style={{ textAlign: "center" }}>
          <div className="section-eyebrow" style={{ justifyContent: "center" }}>Get started today</div>
          <h2 className="section-headline" style={{ marginBottom: "16px" }}>Ready to train smarter?</h2>
          <p style={{ fontSize: "16px", color: "var(--text-muted)", marginBottom: "32px" }}>
            Sign up free and start logging your first workout in minutes.
          </p>
          <div style={{ display: "flex", gap: "16px", justifyContent: "center", flexWrap: "wrap" }}>
            <Link href="/register" className="btn-primary btn-primary-lg">Create Free Account</Link>
            <Link href="/pricing" className="btn-outline">View Pricing</Link>
          </div>
        </div>
      </section>
    </>
  );
}
