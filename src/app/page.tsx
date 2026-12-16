import { redirect } from "next/navigation";
import Link from "next/link";
import type { CSSProperties, ReactNode } from "react";
import { auth } from "@/lib/auth";
import { getPlatformBrand, getPlatformLockup } from "@/lib/platform/brand";
import { GeoGrid } from "@/components/landing/GeoGrid";
import { AVERAGE_AFTER } from "@/components/landing/geo-grid-data";
import { PlayWhenVisible } from "@/components/landing/PlayWhenVisible";
import "./landing.css";

// Public landing page for agencies. One deliberate theme (black canvas, white
// report "paper", red accent); styles are scoped to .lp in ./landing.css.
// All report numbers below are sample data.

const SOURCES = [
  "Search Console",
  "Google Analytics 4",
  "Business Profile",
  "Google Ads",
  "Meta",
  "CallRail",
  "HighLevel",
];

const RANK_BARS = [18, 24, 33, 38, 46, 52, 58, 63, 70, 74, 82, 90];

const QUERIES = [
  { query: "plumber near me", clicks: 412, position: "2.1", up: true },
  { query: "water heater repair", clicks: 268, position: "3.4", up: true },
  { query: "emergency plumber", clicks: 191, position: "1.8", up: true },
  { query: "drain cleaning cost", clicks: 87, position: "6.9", up: false },
];

const AI_ANSWERS = [
  { name: "ChatGPT", named: true },
  { name: "Google AI Overviews", named: true },
  { name: "Perplexity", named: true },
  { name: "Gemini", named: false },
];

const TRAFFIC = [
  { label: "Organic", share: 46, color: "var(--lp-g1)" },
  { label: "Direct", share: 24, color: "#3b82f6" },
  { label: "Paid", share: 16, color: "var(--lp-g3)" },
  { label: "Social", share: 14, color: "#a78bfa" },
];

const LEADS = [
  { label: "Calls", value: "296", delta: "31%", better: "up" },
  { label: "Form leads", value: "64", delta: "12%", better: "up" },
  { label: "Directions", value: "152", delta: "9%", better: "up" },
  { label: "Cost per lead", value: "$38", delta: "14%", better: "down" },
] as const;

const STEPS = [
  {
    title: "Connect your Google",
    body: "Sign in once with your agency's Google account. Search Console, GA4, Business Profile and Ads come with it.",
  },
  {
    title: "Match clients in bulk",
    body: "We suggest which property, profile and ad account belongs to each client. Confirm the list and they're linked.",
  },
  {
    title: "Send the report link",
    body: "Each client gets a live report and a monthly summary we draft for you to review, with 60 days of history from day one.",
  },
];

const BRAND_POINTS = [
  {
    title: "Sent from your inbox",
    body: "Monthly reports go out from your agency's Gmail, and replies come back to you.",
  },
  {
    title: "A summary in plain words",
    body: "Each month we draft what changed and why it matters. You edit it, then send.",
  },
  {
    title: "A login for every client",
    body: "Clients open their report any time, on a page with your logo.",
  },
];

// Traffic donut: four arcs on a circle of r=40 (circumference ≈ 251.3), revealed
// by a mask stroke that sweeps round once the card is on screen.
const DONUT_C = 2 * Math.PI * 40;
const DONUT_ARCS = TRAFFIC.map((t, i) => ({
  ...t,
  length: (t.share / 100) * DONUT_C,
  offset: -(TRAFFIC.slice(0, i).reduce((sum, p) => sum + p.share, 0) / 100) * DONUT_C,
}));

function Donut() {
  return (
    <svg className="lp-donut" viewBox="0 0 112 112" aria-hidden="true">
      <mask id="lp-donut-reveal">
        <circle className="lp-donut-mask" cx="56" cy="56" r="40" />
      </mask>
      <g mask="url(#lp-donut-reveal)">
        {DONUT_ARCS.map((a) => (
          <circle
            key={a.label}
            cx="56"
            cy="56"
            r="40"
            stroke={a.color}
            strokeDasharray={`${a.length} ${DONUT_C}`}
            strokeDashoffset={a.offset}
          />
        ))}
      </g>
    </svg>
  );
}

function demoHref(supportEmail: string | null): string | null {
  const url = process.env.PLATFORM_DEMO_URL?.trim();
  if (url) return url;
  if (supportEmail) return `mailto:${supportEmail}?subject=${encodeURIComponent("Demo request")}`;
  return null;
}

// A change chip. Green means good news, whichever way the number moved.
function Delta({ children, dir = "up", good = true }: { children: ReactNode; dir?: "up" | "down"; good?: boolean }) {
  return (
    <span className={`lp-delta ${good ? "lp-delta-up" : "lp-delta-down"}`}>
      <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true" fill="currentColor">
        <path d={dir === "up" ? "M5 1.5 9 8H1z" : "M5 8.5 1 2h8z"} />
      </svg>
      <span className="sr-only">{dir === "up" ? "up " : "down "}</span>
      {children}
    </span>
  );
}

function rise(ms: number): CSSProperties {
  return { "--rise": `${ms}ms` } as CSSProperties;
}

function PrimaryCtas({ demo, className = "", style }: { demo: string | null; className?: string; style?: CSSProperties }) {
  return (
    <div className={`lp-ctas ${className}`} style={style}>
      {demo ? (
        <>
          <a className="lp-btn lp-btn-red" href={demo}>
            Book a demo
          </a>
          <Link className="lp-btn lp-btn-ghost" href="/login">
            Agency sign in
          </Link>
        </>
      ) : (
        <Link className="lp-btn lp-btn-red" href="/login">
          Agency sign in
        </Link>
      )}
    </div>
  );
}

export default async function Home() {
  const session = await auth();
  if (session?.user) redirect("/dashboard");

  const brand = getPlatformBrand();
  const demo = demoHref(brand.supportEmail);
  const logo = brand.logoDarkUrl ?? brand.logoLightUrl;
  const lockup = getPlatformLockup();
  const mapRank = AVERAGE_AFTER.toFixed(1);

  return (
    <div className="lp">
      <a href="#main" className="sr-only focus:not-sr-only">
        Skip to content
      </a>

      <header className="lp-nav">
        <div className="lp-wrap lp-nav-in">
          <Link href="/" className="lp-logo" aria-label={`${brand.name} home`}>
            {lockup ? (
              // eslint-disable-next-line @next/next/no-img-element -- static SVG
              <img src={lockup.dark} alt="" className="lp-logo-lockup" />
            ) : (
              <>
                {logo ? (
                  // eslint-disable-next-line @next/next/no-img-element -- configured external URL
                  <img src={logo} alt="" className="lp-logo-img" />
                ) : (
                  <span className="lp-logo-mark" aria-hidden="true">
                    {brand.name.trim().charAt(0).toUpperCase()}
                  </span>
                )}
                <span>{brand.name}</span>
              </>
            )}
          </Link>
          <nav className="lp-nav-links" aria-label="Sections">
            <a href="#report">The report</a>
            <a href="#onboarding">Onboarding</a>
            <a href="#your-brand">Your brand</a>
          </nav>
          <div className="lp-nav-cta">
            <Link className="lp-signin" href="/login">
              Sign in
            </Link>
            {demo && (
              <a className="lp-btn lp-btn-red lp-btn-sm" href={demo}>
                Book a demo
              </a>
            )}
          </div>
        </div>
      </header>

      <main id="main">
        <section className="lp-hero">
          <div className="lp-wrap lp-hero-grid">
            <div>
              <h1 className="lp-h1 lp-rise">Show every client the results you earned.</h1>
              <p className="lp-lede lp-rise" style={rise(70)}>
                Search Console, GA4, Business Profile, Ads and call tracking in one live report, with keyword
                rankings, map grids and AI search visibility. It goes to your clients under your agency&apos;s name.
              </p>
              <PrimaryCtas demo={demo} className="lp-rise" style={rise(130)} />
              <div className="lp-sources lp-rise" style={rise(200)}>
                Pulls from the accounts you already use
                <ul>
                  {SOURCES.map((s) => (
                    <li key={s}>{s}</li>
                  ))}
                </ul>
              </div>
            </div>

            <div className="lp-stack">
              <GeoGrid />
              <div className="lp-paper lp-float lp-float-kpi">
                <div className="lp-kpi-label">Profile calls, 30 days</div>
                <div className="lp-row">
                  <span className="lp-kpi-val">184</span>
                  <Delta>38%</Delta>
                </div>
              </div>
              <div className="lp-paper lp-float lp-float-ai">
                <div className="lp-kpi-label">Named in AI answers</div>
                <div className="lp-row">
                  <span className="lp-kpi-val">3 of 4</span>
                  <Delta>2</Delta>
                </div>
              </div>
            </div>
          </div>
        </section>

        <section className="lp-sec lp-sec-tight" id="report">
          <div className="lp-wrap">
            <h2 className="lp-h2">One report your clients will actually open.</h2>
            <p className="lp-sec-lede">
              Every number is pulled from the source, so the report is right the moment it&apos;s sent. No
              screenshots, no spreadsheets.
            </p>

            <div className="lp-bento">
              <PlayWhenVisible className="lp-paper lp-card lp-c-rank">
                <div className="lp-paper-head">
                  <h3 className="lp-paper-title">Keyword rankings</h3>
                  <span className="lp-paper-sub">42 tracked keywords</span>
                </div>
                <div className="lp-tiles lp-tiles-4">
                  <div className="lp-tile">
                    <div className="lp-kpi-label">Top 3</div>
                    <div className="lp-kpi-val">18</div>
                  </div>
                  <div className="lp-tile">
                    <div className="lp-kpi-label">Top 10</div>
                    <div className="lp-kpi-val">31</div>
                  </div>
                  <div className="lp-tile">
                    <div className="lp-kpi-label">Moved up</div>
                    <div className="lp-kpi-val lp-good">+27</div>
                  </div>
                  <div className="lp-tile">
                    <div className="lp-kpi-label">Avg position</div>
                    <div className="lp-kpi-val">6.2</div>
                  </div>
                </div>
                <div className="lp-bars" role="img" aria-label="Keywords in the top 10 rising over 12 weeks">
                  {RANK_BARS.map((h, i) => (
                    <span
                      key={i}
                      className={i < 2 ? "lp-b-low" : i < 5 ? "lp-b-mid" : undefined}
                      style={{ height: `${h}%`, "--i": i } as CSSProperties}
                    />
                  ))}
                </div>
                <div className="lp-bars-x">
                  <span>12 weeks ago</span>
                  <span>Keywords in the top 10</span>
                  <span>This week</span>
                </div>
                <p className="lp-cap">
                  Daily rank checks for every keyword, with the week-on-week movement your client cares about.
                </p>
              </PlayWhenVisible>

              <article className="lp-paper lp-card lp-c-ai">
                <div className="lp-paper-head">
                  <h3 className="lp-paper-title">AI search visibility</h3>
                </div>
                <div className="lp-ai-score">
                  <b>75%</b>
                  <Delta>25 pts</Delta>
                </div>
                <ul className="lp-ai-list">
                  {AI_ANSWERS.map((a) => (
                    <li key={a.name} className="lp-ai-row">
                      {a.name}
                      <span className={`lp-chip ${a.named ? "lp-chip-yes" : "lp-chip-no"}`}>
                        {a.named ? "Named" : "Not yet"}
                      </span>
                    </li>
                  ))}
                </ul>
                <p className="lp-cap">Whether AI assistants recommend your client when someone asks for their service.</p>
              </article>

              <article className="lp-paper lp-card lp-c-gsc">
                <div className="lp-paper-head">
                  <h3 className="lp-paper-title">Search Console</h3>
                  <span className="lp-paper-sub">Last 28 days</span>
                </div>
                <table className="lp-table">
                  <thead>
                    <tr>
                      <th scope="col">Query</th>
                      <th scope="col">Clicks</th>
                      <th scope="col">Position</th>
                    </tr>
                  </thead>
                  <tbody>
                    {QUERIES.map((q) => (
                      <tr key={q.query}>
                        <td>{q.query}</td>
                        <td>{q.clicks}</td>
                        <td className={q.up ? "lp-pos-up" : undefined}>{q.position}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                <p className="lp-cap">The searches that brought people in, and where the site sits for each.</p>
              </article>

              <PlayWhenVisible className="lp-paper lp-card lp-c-ga">
                <div className="lp-paper-head">
                  <h3 className="lp-paper-title">Website visitors</h3>
                  <span className="lp-paper-sub">GA4</span>
                </div>
                <div className="lp-donut-wrap">
                  <Donut />
                  <ul className="lp-legend">
                    {TRAFFIC.map((t) => (
                      <li key={t.label}>
                        <i style={{ background: t.color }} />
                        {t.label}
                        <b>{t.share}%</b>
                      </li>
                    ))}
                  </ul>
                </div>
                <p className="lp-cap">Where visitors came from, and how many became leads.</p>
              </PlayWhenVisible>

              <article className="lp-paper lp-card lp-c-calls">
                <div className="lp-paper-head">
                  <h3 className="lp-paper-title">Calls and leads</h3>
                  <span className="lp-paper-sub">vs last month</span>
                </div>
                <div className="lp-tiles">
                  {LEADS.map((l) => (
                    <div key={l.label} className="lp-tile">
                      <div className="lp-kpi-label">{l.label}</div>
                      <div className="lp-kpi-val">{l.value}</div>
                      <Delta dir={l.better}>{l.delta}</Delta>
                    </div>
                  ))}
                </div>
                <p className="lp-cap">Tracked calls, form fills and Business Profile actions: the results owners judge you on.</p>
              </article>
            </div>
          </div>
        </section>

        <section className="lp-sec lp-sec-flush" id="onboarding">
          <div className="lp-wrap">
            <h2 className="lp-h2">Your whole client list, reporting by this afternoon.</h2>
            <p className="lp-sec-lede">Built for agencies with dozens of local-service clients, not one at a time.</p>
            <ol className="lp-steps">
              {STEPS.map((s, i) => (
                <li key={s.title} className="lp-step">
                  <div className="lp-step-n" aria-hidden="true">
                    {i + 1}
                  </div>
                  <h3>{s.title}</h3>
                  <p>{s.body}</p>
                </li>
              ))}
            </ol>
          </div>
        </section>

        <section className="lp-sec lp-white" id="your-brand">
          <div className="lp-wrap lp-brand-grid">
            <div>
              <h2 className="lp-h2">Your name on every report. Ours on none.</h2>
              <p className="lp-sec-lede">Clients see your logo, your colours and your email address. They never see us.</p>
              <ul className="lp-points">
                {BRAND_POINTS.map((p) => (
                  <li key={p.title}>
                    <span className="lp-tick" aria-hidden="true">
                      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3.5" strokeLinecap="round" strokeLinejoin="round">
                        <path d="M5 12.5l4.5 4.5L19 7.5" />
                      </svg>
                    </span>
                    <div>
                      <b>{p.title}</b>
                      <span>{p.body}</span>
                    </div>
                  </li>
                ))}
              </ul>
            </div>

            <figure className="lp-mail">
              <figcaption className="sr-only">Example of a monthly report email sent in an agency&apos;s name</figcaption>
              <div className="lp-mail-in">
                <div className="lp-mail-meta">
                  <div>
                    <span className="lp-k">From</span>Summit Digital &lt;reports@summitdigital.example&gt;
                  </div>
                  <div>
                    <span className="lp-k">To</span>Dana at Northside Plumbing
                  </div>
                  <div>
                    <span className="lp-k">Subject</span>
                    <b>Your November results</b>
                  </div>
                </div>
                <div className="lp-mail-body">
                  <div className="lp-agency">
                    <i>S</i>Summit Digital
                  </div>
                  <h4>Calls are up 31% this month.</h4>
                  <p>
                    You now show in the top 3 on the map across most of your service area, and ChatGPT names you for
                    &ldquo;emergency plumber&rdquo;. Next month we&apos;re focusing on your drain cleaning pages.
                  </p>
                  <div className="lp-mail-kpis">
                    <div className="lp-tile">
                      <div className="lp-kpi-label">Calls</div>
                      <div className="lp-kpi-val">296</div>
                    </div>
                    <div className="lp-tile">
                      <div className="lp-kpi-label">Clicks</div>
                      <div className="lp-kpi-val">1,040</div>
                    </div>
                    <div className="lp-tile">
                      <div className="lp-kpi-label">Map rank</div>
                      <div className="lp-kpi-val">{mapRank}</div>
                    </div>
                  </div>
                  <span className="lp-mail-btn">Open your live report</span>
                </div>
              </div>
            </figure>
          </div>
        </section>

        <section className="lp-sec lp-final">
          <div className="lp-wrap lp-final-in">
            <h2 className="lp-h2">
              {demo ? "See your first client report in a 20-minute demo." : "Your clients' next report starts here."}
            </h2>
            <p className="lp-sec-lede">
              {demo
                ? "We'll connect one of your client accounts and walk through the report together."
                : "Sign in to connect your Google account and link your clients."}
            </p>
            <PrimaryCtas demo={demo} />
          </div>
        </section>
      </main>

      <footer className="lp-foot">
        <div className="lp-wrap lp-foot-in">
          <span>
            &copy; {new Date().getFullYear()} {brand.name}
          </span>
          <nav aria-label="Legal">
            <Link href="/privacy">Privacy</Link>
            <Link href="/terms">Terms</Link>
            <Link href="/login">Sign in</Link>
          </nav>
        </div>
      </footer>
    </div>
  );
}
