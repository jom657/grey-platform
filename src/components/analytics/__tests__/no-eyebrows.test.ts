/**
 * @jest-environment node
 */
// The analytics surfaces carry no uppercase eyebrows, no abbreviations for source names and no
// MagnetOS leftovers (hero, project-link banner, "SEO-weighted").
import fs from "node:fs";
import path from "node:path";

const ROOT = path.join(process.cwd(), "src/components/analytics");
const FILES = [
  ...fs.readdirSync(path.join(ROOT, "source-views")).map((f) => path.join(ROOT, "source-views", f)),
  ...fs.readdirSync(path.join(ROOT, "overview")).map((f) => path.join(ROOT, "overview", f)),
  ...[
    "source-primitives.tsx",
    "SourceHeader.tsx",
    "SourceTabsBar.tsx",
    "AnalyticsOverviewView.tsx",
    "AiInsightBanner.tsx",
    "HeadlineReadCard.tsx",
    "PerformanceScoresCard.tsx",
    "KeyFindingsCard.tsx",
    "HealthCountTrio.tsx",
    "TopMoversTable.tsx",
  ].map((f) => path.join(ROOT, f)),
].filter((f) => /\.tsx?$/.test(f));

const RULES: [string, RegExp][] = [
  ["uppercase", /\buppercase\b/],
  ["abbreviation", />\s*(GSC|GADS|GHL)\s*</],
  ["MagnetOS leftover", /Marketing performance|linked to a project|SEO-weighted/],
];

it.each(RULES)("no %s in the analytics surfaces", (_name, re) => {
  const offenders = FILES.filter((f) => re.test(fs.readFileSync(f, "utf8"))).map((f) => path.relative(ROOT, f));
  expect(offenders).toEqual([]);
});
