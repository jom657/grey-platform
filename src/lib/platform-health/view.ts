// Shapes the Health page's data for display (design 2026-12-05, Health page):
// problem categories for the filter chips, problems regrouped per agency, and
// one agency list that merges health counts with onboarding progress. Pure.
import type { AgencyHealthRow, NeedsAttentionGroup } from "./read";

export type HealthCategory = "logins" | "analytics" | "automations" | "email";
export const CATEGORIES: { key: HealthCategory; label: string; tag: string }[] = [
  { key: "logins", label: "Logins", tag: "Login" },
  { key: "analytics", label: "Analytics", tag: "Analytics" },
  { key: "automations", label: "Automations", tag: "Automation" },
  { key: "email", label: "Client email", tag: "Email" },
];

const CATEGORY_OF: Record<string, HealthCategory> = {
  GREY_NOT_CONNECTED: "logins",
  LOGIN_BROKEN: "logins",
  ANALYTICS_FAILING: "analytics",
  ANALYTICS_STALE: "analytics",
  AUTOMATION_FAILED: "automations",
  CLIENT_EMAIL_OFF: "email",
};

/** A problem kind's category; unknown kinds count as logins (the most urgent bucket) so they're never hidden. */
export function categoryOf(kind: string): HealthCategory {
  return CATEGORY_OF[kind] ?? "logins";
}

export function parseCategory(v: string | undefined): HealthCategory | null {
  return CATEGORIES.some((c) => c.key === v) ? (v as HealthCategory) : null;
}

const groupSize = (g: NeedsAttentionGroup) => g.items.length + g.more;

/** Open problems per category (shown rows plus the capped "more"). */
export function categoryCounts(groups: NeedsAttentionGroup[]): Record<HealthCategory, number> {
  const out: Record<HealthCategory, number> = { logins: 0, analytics: 0, automations: 0, email: 0 };
  for (const g of groups) out[categoryOf(g.kind)] += groupSize(g);
  return out;
}

export type ProblemRow = NeedsAttentionGroup["items"][number] & { kind: string; category: HealthCategory };
export type AgencyProblems = { agencyId: string | null; agencyName: string; rows: ProblemRow[]; more: number };

/**
 * The (agency, kind) groups regrouped per agency, keeping the reader's order
 * (platform-level first, then agencies by name, kinds by urgency). With a
 * category, only that category's problems.
 */
export function problemsByAgency(groups: NeedsAttentionGroup[], category: HealthCategory | null = null): AgencyProblems[] {
  const out: AgencyProblems[] = [];
  const byKey = new Map<string, AgencyProblems>();
  for (const g of groups) {
    const cat = categoryOf(g.kind);
    if (category && cat !== category) continue;
    const key = `${g.agencyId ?? "-"}|${g.agencyName}`;
    let a = byKey.get(key);
    if (!a) {
      a = { agencyId: g.agencyId, agencyName: g.agencyName, rows: [], more: 0 };
      byKey.set(key, a);
      out.push(a);
    }
    a.rows.push(...g.items.map((i) => ({ ...i, kind: g.kind, category: cat })));
    a.more += g.more;
  }
  return out;
}

export type OnboardingRow = { agencyId: string; agencyName: string; complete: number; total: number };
export type AgencySummary = AgencyHealthRow & {
  problems: number;
  /** Onboarding: active clients fully connected, of all active clients. */
  connected: number;
  connectTotal: number;
};

/**
 * One row per agency: health counts plus onboarding progress, sorted with
 * problems first (most first), then by name. Agencies with no clients are
 * returned apart so the page can fold them away.
 */
export function agencySummaries(
  agencies: AgencyHealthRow[],
  onboarding: OnboardingRow[],
): { active: AgencySummary[]; empty: AgencySummary[] } {
  const ob = new Map(onboarding.map((o) => [o.agencyId, o]));
  const rows = agencies.map((a) => ({
    ...a,
    problems: a.logins + a.analytics + a.automations + (a.clientEmail === "OFF" ? 1 : 0),
    connected: ob.get(a.id)?.complete ?? 0,
    connectTotal: ob.get(a.id)?.total ?? 0,
  }));
  const sorted = rows.sort((x, y) => Number(y.problems > 0) - Number(x.problems > 0) || y.problems - x.problems || x.name.localeCompare(y.name));
  return { active: sorted.filter((r) => r.clients > 0), empty: sorted.filter((r) => r.clients === 0) };
}
