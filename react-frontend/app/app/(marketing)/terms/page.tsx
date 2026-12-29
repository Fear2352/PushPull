import Link from "next/link";

import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Terms of Service",
  description:
    "Terms of Service and Privacy Policy for Push-Pull — the Git-style version control platform for workouts and workout programs.",
  alternates: { canonical: "/terms" },
  openGraph: {
    title: "Terms of Service | Push-Pull",
    description:
      "Terms of Service and Privacy Policy for Push-Pull.",
    url: "/terms",
  },
  twitter: {
    title: "Terms of Service | Push-Pull",
    description:
      "Terms of Service and Privacy Policy for Push-Pull.",
  },
};

const LAST_UPDATED = "2026-04-19";

export default function TermsPage() {
  return (
    <>
      <section className="page-hero">
        <div className="page-hero-inner">
          <div className="page-eyebrow">Legal</div>
          <h1 className="page-headline">
            TERMS OF
            <br />
            SERVICE.
          </h1>
          <p className="page-sub">
            A plain-English description of how Push-Pull works, what you agree
            to when you use it, and how we handle your data.
          </p>
          <p
            style={{
              fontSize: "13px",
              color: "var(--text-muted)",
              marginTop: "16px",
            }}
          >
            Last updated: {LAST_UPDATED}
          </p>
        </div>
      </section>

      <section className="content-section">
        <div className="section-inner">
          <div className="about-section">
            <div className="about-block">
              <h2 className="about-block-title">1. Overview</h2>
              <p className="about-block-text">
                Push-Pull (&ldquo;we&rdquo;, &ldquo;us&rdquo;) is a
                version-controlled platform for building, sharing, and logging
                workouts and workout programs. By creating an account or using
                the service you agree to these terms. If you do not agree,
                please do not use the service.
              </p>
              <p className="about-block-text">
                These terms are written to be readable. They are not a
                substitute for legal advice, and we will revise them as the
                product matures — material changes will be announced on the
                service before they take effect.
              </p>
            </div>

            <div
              style={{
                borderTop: "1px solid var(--border)",
                paddingTop: "64px",
              }}
            >
              <div className="about-block">
                <h2 className="about-block-title">2. Your Account</h2>
                <p className="about-block-text">
                  You are responsible for keeping your password safe and for
                  all activity on your account. Accounts are for a single
                  person — do not share login credentials. You must be at
                  least 13 years old to register.
                </p>
                <p className="about-block-text">
                  We require a verified email address before the app becomes
                  usable. This is how we contact you about security events
                  (password resets, suspicious sign-ins) and nothing else —
                  we do not send marketing email.
                </p>
              </div>
            </div>

            <div
              style={{
                borderTop: "1px solid var(--border)",
                paddingTop: "64px",
              }}
            >
              <div className="about-block">
                <h2 className="about-block-title">3. Your Content</h2>
                <p className="about-block-text">
                  Exercises, exercise bundles, workouts, and programs that you
                  create are yours. You retain full ownership. You grant us a
                  limited licence to host, display, and transmit your content
                  so that the service can function — for example, rendering
                  public workouts on the discover page or letting another user
                  fork a workout you have marked public.
                </p>
                <p className="about-block-text">
                  Visibility is your call. Every repo has a visibility setting
                  (private, unlisted, public). We respect it. Private repos
                  are returned as 404 to anyone who is not the owner — they
                  are never listed, indexed, or exposed via search.
                </p>
                <p className="about-block-text">
                  Workout logs are always private to you. They are never shown
                  on the discover page, never included in public exports, and
                  never seen by another user.
                </p>
              </div>
            </div>

            <div
              style={{
                borderTop: "1px solid var(--border)",
                paddingTop: "64px",
              }}
            >
              <div className="about-block">
                <h2 className="about-block-title">4. Acceptable Use</h2>
                <p className="about-block-text">
                  Use the service the way you would expect anyone else to —
                  don&apos;t abuse other users, don&apos;t scrape the platform
                  at scale, don&apos;t upload content that is illegal, harmful,
                  or infringing. We may suspend or remove accounts that do any
                  of these things, and we may remove content that does.
                </p>
                <p className="about-block-text">
                  The service is not a medical product. The exercises,
                  workouts, and programs hosted here are user-generated — we
                  do not vet them for safety. Train at your own risk, and
                  consult a qualified professional if you are unsure whether a
                  given workout is appropriate for you.
                </p>
              </div>
            </div>

            <div
              style={{
                borderTop: "1px solid var(--border)",
                paddingTop: "64px",
              }}
            >
              <div className="about-block">
                <h2 className="about-block-title">
                  5. Cookies &amp; Privacy
                </h2>
                <p className="about-block-text">
                  We only set cookies that are strictly necessary for the
                  service to function: a session cookie that keeps you signed
                  in, and a CSRF token that protects state-changing requests.
                  We do not set analytics, advertising, or third-party
                  tracking cookies. There is no separate cookie banner
                  because there is nothing optional to consent to — the
                  cookies we use are required for the platform to work at
                  all.
                </p>
                <p className="about-block-text">
                  Your acceptance of these terms, recorded at registration,
                  covers this cookie usage. If we ever add analytics or any
                  non-essential cookies, we will update these terms and ask
                  for fresh consent before setting them.
                </p>
                <p className="about-block-text">
                  We store the minimum data needed to run the service: your
                  username, email, a hashed password, the workouts and logs
                  you create, and basic request metadata (IP address, user
                  agent) retained briefly for rate limiting and security. We
                  do not sell any data to third parties.
                </p>
              </div>
            </div>

            <div
              style={{
                borderTop: "1px solid var(--border)",
                paddingTop: "64px",
              }}
            >
              <div className="about-block">
                <h2 className="about-block-title">6. Account Deletion</h2>
                <p className="about-block-text">
                  You can delete your account at any time from the settings
                  page. Account deletion removes your profile, private repos,
                  and workout logs. Content you have contributed to someone
                  else&apos;s public repo (via merged commits) remains with
                  that repo — removing it retroactively would rewrite another
                  user&apos;s history.
                </p>
                <p className="about-block-text">
                  We may suspend or close accounts that violate these terms,
                  are reported for abuse, or are inactive for extended
                  periods.
                </p>
              </div>
            </div>

            <div
              style={{
                borderTop: "1px solid var(--border)",
                paddingTop: "64px",
              }}
            >
              <div className="about-block">
                <h2 className="about-block-title">
                  7. Liability &amp; Warranty
                </h2>
                <p className="about-block-text">
                  The service is provided &ldquo;as is&rdquo;. We do our best
                  to keep it running and correct, but we cannot guarantee
                  uninterrupted availability, absence of bugs, or that any
                  particular workout or program will achieve a particular
                  outcome. To the extent permitted by law, our liability is
                  limited to the fees you have paid for the service in the
                  preceding twelve months (which, at time of writing, is
                  zero).
                </p>
              </div>
            </div>

            <div
              style={{
                borderTop: "1px solid var(--border)",
                paddingTop: "64px",
              }}
            >
              <div className="about-block">
                <h2 className="about-block-title">
                  8. Changes to These Terms
                </h2>
                <p className="about-block-text">
                  We may update these terms as the service evolves. If we make
                  changes that materially affect your rights, we will notify
                  you through the service or by email before the changes take
                  effect. Continued use after that notice means you accept the
                  updated terms.
                </p>
              </div>
            </div>

            <div
              style={{
                borderTop: "1px solid var(--border)",
                paddingTop: "64px",
              }}
            >
              <div className="about-block">
                <h2 className="about-block-title">9. Contact</h2>
                <p className="about-block-text">
                  Questions, concerns, or bug reports — email us at{" "}
                  <a
                    href="mailto:info@push-pull.dev"
                    style={{ color: "var(--accent)" }}
                  >
                    info@push-pull.dev
                  </a>
                  .
                </p>
              </div>
            </div>
          </div>
        </div>
      </section>

      <section className="content-section-alt">
        <div className="section-inner" style={{ textAlign: "center" }}>
          <h2 className="section-headline" style={{ marginBottom: "16px" }}>
            Ready to train?
          </h2>
          <p
            style={{
              fontSize: "16px",
              color: "var(--text-muted)",
              marginBottom: "32px",
            }}
          >
            Create a free account and start versioning your workouts today.
          </p>
          <div
            style={{
              display: "flex",
              gap: "16px",
              justifyContent: "center",
              flexWrap: "wrap",
            }}
          >
            <Link href="/register" className="btn-primary btn-primary-lg">
              Create Free Account
            </Link>
            <Link href="/about" className="btn-outline">
              About Push-Pull
            </Link>
          </div>
        </div>
      </section>
    </>
  );
}
