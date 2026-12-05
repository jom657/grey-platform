// Plain-English sentences and the headline numbers for the top of the client report. Pure.
import { monthName } from "@/components/client-report/format";
import type { ClientReport, Headline, HeadlineKey } from "@/lib/reports/report-core";

const ORDER: { key: HeadlineKey; label: string }[] = [
  { key: "calls", label: "Calls" },
  { key: "leads", label: "Leads" },
  { key: "gscClicks", label: "Clicks from Google" },
  { key: "sessions", label: "Website visits" },
  { key: "gbpActions", label: "Profile actions" },
];
const MAX_HEADLINE = 4;

/** Up to four headline numbers: live tiles (not stale or without data), or hero calls plus the monthly KPIs. Never a null value. */
export function buildHeadline(report: Pick<ClientReport, "live" | "kpis" | "hero">): Headline[] {
  const source = (key: HeadlineKey): { value: number | null; prev: number | null } | null => {
    if (report.live) {
      const t = report.live.tiles.find((x) => x.key === key);
      // A tile with nothing loaded, or a source that is behind, is not a headline number.
      return !t || t.noData || t.stale ? null : t;
    }
    if (key === "calls") return report.hero.calls;
    return report.kpis.find((k) => k.key === key) ?? null;
  };
  const out: Headline[] = [];
  for (const { key, label } of ORDER) {
    const s = source(key);
    if (s && s.value !== null) out.push({ key, label, value: s.value, prev: s.prev });
  }
  return out.slice(0, MAX_HEADLINE);
}

const find = (headline: Headline[], key: HeadlineKey) => headline.find((x) => x.key === key);
/** How many more than before, or 0 when it isn't up (or there is nothing to compare). */
const rise = (h: Headline | undefined) => (h && h.prev !== null && h.value > h.prev ? h.value - h.prev : 0);

export function buildVerdict(input: { live: boolean; month: string; headline: Headline[] }): string {
  const { headline } = input;
  const name = monthName(input.month);
  const when = input.live ? "this month" : `in ${name}`;
  const calls = rise(find(headline, "calls"));
  const leads = rise(find(headline, "leads"));
  const google = rise(find(headline, "gscClicks")) > 0;
  const profile = rise(find(headline, "gbpActions")) > 0;
  if (google && calls) return `More people found you on Google ${when}, and ${calls} more of them called.`;
  if (calls) return calls === 1 ? `1 more person called you ${when}.` : `${calls} more people called you ${when}.`;
  if (leads) return `You got ${leads} more ${leads === 1 ? "lead" : "leads"} ${when}.`;
  if (google) return `More people found you on Google ${when}.`;
  if (profile) return `More people took action on your Google profile ${when}.`;
  return input.live ? `Here's how ${name} is going.` : `Here's how ${name} went.`;
}

export function buildAnalyticsVerdict(input: { headline: Headline[] }): string {
  if (rise(find(input.headline, "gscClicks")) > 0) return "Google is sending you more customers.";
  if (rise(find(input.headline, "sessions")) > 0) return "More people visited your website.";
  return "Here's where your customers came from.";
}
