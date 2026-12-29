import Link from "next/link";

import type { Metadata } from "next";

export const metadata: Metadata = {
  // No `title` — the marketing landing inherits the root literal "Push-Pull"
  // from `app/layout.tsx` (MT-10).
  description:
    "Create, share, fork, and version your workouts and programs. A modern workout platform built for serious athletes — powered by Git-style versioning.",
  alternates: { canonical: "/" },
  openGraph: {
    title: "Push-Pull",
    description:
      "Create, share, fork, and version your workouts and programs. Built for serious athletes.",
    url: "/",
  },
  twitter: {
    title: "Push-Pull",
    description:
      "Create, share, fork, and version your workouts and programs. Built for serious athletes.",
  },
};

const weekDays = [
  { day: "Mon", label: "PUSH", active: true, rest: false, dot: "#d4ff00" },
  { day: "Tue", label: "PULL", active: false, rest: false, dot: "#d4ff00" },
  { day: "Wed", label: "LEGS", active: false, rest: false, dot: "#d4ff00" },
  { day: "Thu", label: "REST", active: false, rest: true, dot: "#555" },
  { day: "Fri", label: "PUSH", active: false, rest: false, dot: "#d4ff00" },
  { day: "Sat", label: "PULL", active: false, rest: false, dot: "#d4ff00" },
  { day: "Sun", label: "REST", active: false, rest: true, dot: "#555" },
];

const exercises = [
  { name: "Bench Press", sets: "4", pct: 90, color: "#d4ff00" },
  { name: "Incline DB Press", sets: "3", pct: 75, color: "#d4ff00" },
  { name: "Cable Fly", sets: "3", pct: 60, color: "rgba(212,255,0,0.5)" },
  { name: "Lateral Raise", sets: "4", pct: 50, color: "rgba(212,255,0,0.35)" },
];

const features = [
  {
    icon: "📋",
    title: "Fork & Share Programs",
    desc: "Browse the community, fork any workout or program, and make it your own — Git-style version control for training.",
  },
  {
    icon: "📝",
    title: "Set-by-Set Logging",
    desc: "Log every set, rep, and weight in real time. Standard sets, dropsets, clusters, rest-pause, myoreps — all tracked.",
  },
  {
    icon: "🔄",
    title: "Commit History & Diffs",
    desc: "Every change is a commit. View the full DAG, compare any two versions side-by-side, merge branches, and squash history.",
  },
  {
    icon: "🏗️",
    title: "Block-Based Workout Builder",
    desc: "Build workouts with nested blocks up to 10 levels deep. Drag exercises and blocks freely across parents.",
  },
  {
    icon: "📊",
    title: "Progress Stats & Heatmaps",
    desc: "Volume tracking, estimated 1RM, muscle group heatmaps, and per-exercise progression charts — calculated automatically.",
  },
  {
    icon: "🤝",
    title: "Discover & Star",
    desc: "Search exercises, bundles, workouts, and programs. Star your favorites, follow athletes, and discover what works.",
  },
];

const plannerDays = [
  {
    day: "MON",
    type: "PUSH",
    tag: "Upper",
    tagColor: "rgba(212,255,0,0.2)",
    tagText: "#d4ff00",
    exercises: ["Bench Press 4x8", "OHP 3x10", "Lateral Raise 4x15"],
    intensity: 85,
    color: "#d4ff00",
    rest: false,
  },
  {
    day: "TUE",
    type: "PULL",
    tag: "Upper",
    tagColor: "rgba(100,200,255,0.15)",
    tagText: "#64c8ff",
    exercises: ["Barbell Row 4x8", "Pull-ups 3xF", "Face Pull 3x15"],
    intensity: 80,
    color: "#64c8ff",
    rest: false,
  },
  {
    day: "WED",
    type: "LEGS",
    tag: "Lower",
    tagColor: "rgba(255,140,50,0.15)",
    tagText: "#ff8c32",
    exercises: ["Squat 4x6", "RDL 3x10", "Leg Press 3x12"],
    intensity: 90,
    color: "#ff8c32",
    rest: false,
  },
  {
    day: "THU",
    type: "REST",
    tag: "Recovery",
    tagColor: "rgba(255,255,255,0.05)",
    tagText: "#555",
    exercises: ["Active recovery", "Stretching", "Foam rolling"],
    intensity: 15,
    color: "#333",
    rest: true,
  },
  {
    day: "FRI",
    type: "PUSH",
    tag: "Upper",
    tagColor: "rgba(212,255,0,0.2)",
    tagText: "#d4ff00",
    exercises: ["Incline DB 4x10", "Dips 3x12", "Cable Fly 3x15"],
    intensity: 78,
    color: "#d4ff00",
    rest: false,
  },
  {
    day: "SAT",
    type: "PULL",
    tag: "Upper",
    tagColor: "rgba(100,200,255,0.15)",
    tagText: "#64c8ff",
    exercises: ["Deadlift 3x5", "Chin-ups 4x8", "Curl 3x12"],
    intensity: 88,
    color: "#64c8ff",
    rest: false,
  },
  {
    day: "SUN",
    type: "REST",
    tag: "Recovery",
    tagColor: "rgba(255,255,255,0.05)",
    tagText: "#555",
    exercises: ["Rest day", "Light cardio", "Meal prep"],
    intensity: 10,
    color: "#333",
    rest: true,
  },
];

const organizationJsonLd = {
  "@context": "https://schema.org",
  "@type": "Organization",
  name: "Push-Pull",
  url: "https://push-pull.dev",
  logo: "https://push-pull.dev/icon.svg",
  description:
    "Git-style version control for workouts and workout programs.",
};

export default function Home() {
  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(organizationJsonLd) }}
      />
      {/* ─── Hero ─── */}
      <section className="hero">
        <div className="hero-bg-lines" />
        <div className="hero-inner">
          <div className="hero-left">
            <div className="hero-eyebrow">
              <span className="eyebrow-dot" />
              VERSION CONTROL FOR YOUR TRAINING
            </div>
            <h1 className="hero-headline">
              LOG IT.<br />
              <span className="hero-headline-accent">OWN IT.</span>
            </h1>
            <p className="hero-sub">
              Build exercises, bundle them into workouts, schedule programs, log every session,
              and share it all with a community of serious lifters — powered by Git-style version control.
            </p>
            <div className="hero-ctas">
              <Link href="/register" className="btn-primary btn-primary-xl">
                Create Free Account
              </Link>
              <Link href="/features" className="btn-ghost btn-ghost-xl">
                <span className="play-icon" aria-hidden="true">&#9654;</span>
                See How It Works
              </Link>
            </div>
          </div>

          {/* Hero App Card */}
          <div className="hero-right">
            <div className="app-card">
              <div className="app-card-header">
                <div>
                  <div className="app-card-label">Current Program</div>
                  <div className="app-card-title">Push / Pull / Legs</div>
                </div>
                <div className="week-badge">WEEK 6</div>
              </div>

              <div className="mini-week">
                {weekDays.map((d) => (
                  <div
                    key={d.day}
                    className={`mini-day${d.active ? " mini-day-active" : ""}${d.rest ? " mini-day-rest" : ""}`}
                  >
                    <span className="mini-day-label">{d.day}</span>
                    <span
                      className="mini-day-dot"
                      style={{ background: d.dot }}
                    />
                  </div>
                ))}
              </div>

              <div className="day-detail">
                <div className="day-detail-header">
                  <div>
                    <div
                      className="day-type-badge"
                      style={{
                        background: "rgba(212,255,0,0.1)",
                        color: "#d4ff00",
                        border: "1px solid rgba(212,255,0,0.25)",
                      }}
                    >
                      PUSH
                    </div>
                    <div className="day-name">Monday — Chest & Shoulders</div>
                  </div>
                  <div
                    className="intensity-ring"
                    style={
                      {
                        "--pct": "85%",
                        "--ring-color": "#d4ff00",
                      } as React.CSSProperties
                    }
                  >
                    <div className="intensity-inner">
                      <span className="intensity-num">85</span>
                      <span className="intensity-label">%</span>
                    </div>
                  </div>
                </div>

                <div className="exercises-list">
                  {exercises.map((ex) => (
                    <div key={ex.name} className="exercise-row">
                      <span className="exercise-name">{ex.name}</span>
                      <span className="exercise-sets">{ex.sets}x</span>
                      <div className="exercise-bar-track">
                        <div
                          className="exercise-bar-fill"
                          style={{
                            width: `${ex.pct}%`,
                            background: ex.color,
                          }}
                        />
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              <div className="app-card-footer">
                <span className="streak">12-day streak</span>
                <span className="card-action">Log Workout &rarr;</span>
              </div>
            </div>

            {/* Floating cards */}
            <div className="float-card float-card-1">
              <div className="float-stat">+14%</div>
              <div className="float-label">Volume this week</div>
            </div>
            <div className="float-card float-card-2">
              <div className="float-icon" aria-hidden="true">&#9733;</div>
              <div>
                <div style={{ fontSize: 13, fontWeight: 700, color: "var(--text)" }}>
                  New PR
                </div>
                <div className="float-label">Bench 245 lbs</div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* ─── Features Grid ─── */}
      <section className="features-section">
        <div className="section-inner">
          <div className="section-eyebrow">What you get</div>
          <h2 className="section-headline">
            EVERYTHING YOU NEED<br />TO TRAIN SMARTER.
          </h2>
          <div className="features-grid">
            {features.map((f) => (
              <div key={f.title} className="feature-card">
                <div className="feature-icon" aria-hidden="true">{f.icon}</div>
                <div className="feature-title">{f.title}</div>
                <div className="feature-desc">{f.desc}</div>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* ─── Weekly Planner ─── */}
      <section className="planner-section">
        <div className="section-inner">
          <div className="section-eyebrow">Your week at a glance</div>
          <h2 className="section-headline">
            PLAN YOUR WEEK.<br />EXECUTE WITH PURPOSE.
          </h2>
          <div className="week-grid">
            {plannerDays.map((d) => (
              <div
                key={d.day}
                className={`week-card${d.rest ? " week-card-rest" : ""}`}
              >
                <div className="week-card-top">
                  <span className="week-card-day">{d.day}</span>
                  <span
                    className="week-card-tag"
                    style={{
                      background: d.tagColor,
                      color: d.tagText,
                      borderColor: d.tagText,
                    }}
                  >
                    {d.tag}
                  </span>
                </div>
                <div className="week-card-type">{d.type}</div>
                <div className="week-card-exercises">
                  {d.exercises.map((ex) => (
                    <div key={ex} className="week-card-ex">
                      {ex}
                    </div>
                  ))}
                </div>
                <div className="week-card-intensity">
                  <div className="intensity-track">
                    <div
                      className="intensity-fill"
                      style={{
                        width: `${d.intensity}%`,
                        background: d.color,
                      }}
                    />
                  </div>
                  <span className="intensity-pct">{d.intensity}%</span>
                </div>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* ─── CTA ─── */}
      <section className="cta-section">
        <div className="cta-inner">
          <div className="cta-eyebrow">Ready to start?</div>
          <h2 className="cta-headline">
            YOUR NEXT<br />PROGRAM STARTS HERE.
          </h2>
          <p className="cta-sub">
            Currently completely free. Get started in seconds.
          </p>
          <div style={{ display: "flex", gap: 16, flexWrap: "wrap", justifyContent: "center" }}>
            <Link href="/register" className="btn-primary btn-primary-xl">
              Create Free Account
            </Link>
            <Link href="/pricing" className="btn-outline btn-outline-xl">
              View Pricing
            </Link>
          </div>
        </div>
      </section>
    </>
  );
}
