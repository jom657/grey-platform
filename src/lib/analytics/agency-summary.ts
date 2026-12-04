// The all-agencies Analytics view: one row per agency, built from the clients'
// Health Score rows (src/lib/analytics/health-score.ts). Pure, so it's tested
// without the store. Jom, 2026-12-05 (docs/superpowers/specs/2026-12-05-agency-summary-design.md).
import type { ClientHealthRow, ClientTier } from "./analysis-types";

export type SummaryMetric = { current: number; prior: number; /** null when prior is 0. */ deltaPct: number | null };

export type AgencySummaryRow = {
  agencyId: string;
  name: string;
  /** Active analytics clients. */
  clientCount: number;
  /** Mean Health Score of rated clients (50 = flat); null when none is rated. */
  score: number | null;
  improving: number;
  steady: number;
  declining: number;
  /** Tracking issue, no data, or critical. */
  needsAttention: number;
  searchClicks: SummaryMetric;
  gbpActions: SummaryMetric;
  leads: SummaryMetric;
};

const IMPROVING: ClientTier[] = ["star", "growing"];
const DECLINING: ClientTier[] = ["at-risk", "critical"];
const ATTENTION: ClientTier[] = ["tracking-issue", "no-data", "critical"];
const UNRATED: ClientTier[] = ["tracking-issue", "no-data"];

function metric(current: number, prior: number): SummaryMetric {
  return { current, prior, deltaPct: prior > 0 ? Math.round(((current - prior) / prior) * 100) : null };
}

export function buildAgencySummary(
  agencies: Array<{ id: string; name: string }>,
  rows: ClientHealthRow[],
  agencyOfClient: Map<string, string>,
): AgencySummaryRow[] {
  const byAgency = new Map<string, ClientHealthRow[]>();
  for (const r of rows) {
    const agencyId = agencyOfClient.get(r.clientId);
    if (!agencyId) continue;
    byAgency.set(agencyId, [...(byAgency.get(agencyId) ?? []), r]);
  }

  const out = agencies.map((a): AgencySummaryRow => {
    const own = byAgency.get(a.id) ?? [];
    const rated = own.filter((r) => !UNRATED.includes(r.tier));
    const sum = (f: (r: ClientHealthRow) => number) => own.reduce((n, r) => n + f(r), 0);
    return {
      agencyId: a.id,
      name: a.name,
      clientCount: own.length,
      score: rated.length ? Math.round(rated.reduce((n, r) => n + r.score, 0) / rated.length) : null,
      improving: own.filter((r) => IMPROVING.includes(r.tier)).length,
      steady: own.filter((r) => r.tier === "stable").length,
      declining: own.filter((r) => DECLINING.includes(r.tier)).length,
      needsAttention: own.filter((r) => ATTENTION.includes(r.tier)).length,
      searchClicks: metric(sum((r) => r.totals.gscClicksCurrent), sum((r) => r.totals.gscClicksPrior)),
      gbpActions: metric(sum((r) => r.totals.gbpCallsDirectionsCurrent), sum((r) => r.totals.gbpCallsDirectionsPrior)),
      leads: metric(
        sum((r) => r.totals.lsaLeadsCurrent + r.totals.adsConversionsCurrent),
        sum((r) => r.totals.lsaLeadsPrior + r.totals.adsConversionsPrior),
      ),
    };
  });

  // Worst score first; agencies with no rated client last, by name.
  return out.sort((x, y) => {
    if (x.score === null || y.score === null) {
      if (x.score === y.score) return x.name.localeCompare(y.name);
      return x.score === null ? 1 : -1;
    }
    return x.score - y.score || x.name.localeCompare(y.name);
  });
}
