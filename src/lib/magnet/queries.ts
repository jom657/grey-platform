import { magnetQuery } from "./db";
import { gbpPortfolioTotals } from "./gbp-queries";
import type {
  AnalyticsWindow,
  ClientRow,
  CustomRange,
  MagnetClient,
  OverviewKpis,
  WindowRange,
} from "./types";

// ── Window math ───────────────────────────────────────────────────────────────

function fmtDate(d: Date): string {
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, "0");
  const day = String(d.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function addDays(d: Date, n: number): Date {
  const r = new Date(d);
  r.setUTCDate(r.getUTCDate() + n);
  return r;
}

function parseISODate(iso: string): Date {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(Date.UTC(y, (m ?? 1) - 1, d ?? 1));
}

/**
 * Resolve a window key into [currentStart, currentEnd) + matching prior period.
 * End is exclusive (day after the last included day) so date ranges compose cleanly.
 *
 * When `key === "custom"`, `custom` must be provided (inclusive start + end).
 * Falls back to 30d if not supplied.
 */
export function resolveWindow(
  key: AnalyticsWindow,
  now: Date = new Date(),
  custom?: CustomRange
): WindowRange {
  const today = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const tomorrow = addDays(today, 1);

  if (key === "custom" && custom) {
    const start = parseISODate(custom.start);
    const inclusiveEnd = parseISODate(custom.end);
    const exclusiveEnd = addDays(inclusiveEnd, 1);
    const days = Math.max(
      1,
      Math.round((exclusiveEnd.getTime() - start.getTime()) / 86_400_000)
    );
    const priorEnd = start;
    const priorStart = addDays(start, -days);
    return {
      currentStart: fmtDate(start),
      currentEnd: fmtDate(exclusiveEnd),
      priorStart: fmtDate(priorStart),
      priorEnd: fmtDate(priorEnd),
      days,
    };
  }

  if (key === "7d" || key === "30d") {
    const days = key === "7d" ? 7 : 30;
    const currentStart = addDays(tomorrow, -days);
    const priorEnd = currentStart;
    const priorStart = addDays(currentStart, -days);
    return {
      currentStart: fmtDate(currentStart),
      currentEnd: fmtDate(tomorrow),
      priorStart: fmtDate(priorStart),
      priorEnd: fmtDate(priorEnd),
      days,
    };
  }

  // MTD — from the 1st of the month through today, prior is the same number of days
  // ending at the 1st of the month.
  const firstOfMonth = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), 1));
  const days = Math.max(1, Math.round((tomorrow.getTime() - firstOfMonth.getTime()) / 86_400_000));
  const priorEnd = firstOfMonth;
  const priorStart = addDays(firstOfMonth, -days);
  return {
    currentStart: fmtDate(firstOfMonth),
    currentEnd: fmtDate(tomorrow),
    priorStart: fmtDate(priorStart),
    priorEnd: fmtDate(priorEnd),
    days,
  };
}

function deltaPct(current: number, prior: number): number | null {
  if (prior <= 0) return null;
  return Math.round(((current - prior) / prior) * 100);
}

// ── Client lookups ────────────────────────────────────────────────────────────

const CLIENT_COLUMNS =
  "id, client_name, business_name, website, ga_id, ghl_location_id, fb_account_id, google_ads_id, lsa_customer_id, client_status, gbp_location_ids";

export async function listMagnetClients(): Promise<MagnetClient[]> {
  return magnetQuery<MagnetClient>(
    `SELECT ${CLIENT_COLUMNS} FROM clients ORDER BY business_name ASC NULLS LAST`
  );
}

export async function findMagnetClientByBusinessName(
  name: string
): Promise<MagnetClient | null> {
  const rows = await magnetQuery<MagnetClient>(
    `SELECT ${CLIENT_COLUMNS}
       FROM clients
      WHERE LOWER(TRIM(business_name)) = LOWER(TRIM($1))
      LIMIT 1`,
    [name]
  );
  return rows[0] ?? null;
}

export async function getMagnetClient(id: number): Promise<MagnetClient | null> {
  const rows = await magnetQuery<MagnetClient>(
    `SELECT ${CLIENT_COLUMNS} FROM clients WHERE id = $1 LIMIT 1`,
    [id]
  );
  return rows[0] ?? null;
}

// ── KPI building blocks ───────────────────────────────────────────────────────
//
// Each helper takes the resolved keys we need to join on and a date window
// [start, end). All return numeric scalars — aggregation happens here so the
// caller composes a single typed result.

type AnyRow = Record<string, unknown>;
const num = (v: unknown): number => {
  if (v == null) return 0;
  if (typeof v === "number") return v;
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};

/** Sum fb_ads.spend across account ids. */
async function sumFbSpend(
  accountIds: string[],
  start: string,
  end: string
): Promise<number> {
  if (accountIds.length === 0) return 0;
  const rows = await magnetQuery<AnyRow>(
    `SELECT COALESCE(SUM(spend), 0) AS total
       FROM fb_ads
      WHERE account_id = ANY($1::text[])
        AND date >= $2::date AND date < $3::date`,
    [accountIds, start, end]
  );
  return num(rows[0]?.total);
}

/** Sum google_ads.cost across customer ids. */
async function sumGoogleAdsCost(
  customerIds: string[],
  start: string,
  end: string
): Promise<number> {
  if (customerIds.length === 0) return 0;
  const rows = await magnetQuery<AnyRow>(
    `SELECT COALESCE(SUM(cost), 0) AS total
       FROM google_ads
      WHERE customer_id = ANY($1::text[])
        AND date >= $2::date AND date < $3::date`,
    [customerIds, start, end]
  );
  return num(rows[0]?.total);
}

async function countGhlForms(
  locationIds: string[],
  start: string,
  end: string
): Promise<number> {
  if (locationIds.length === 0) return 0;
  const rows = await magnetQuery<AnyRow>(
    `SELECT COUNT(*)::int AS total
       FROM ghl_forms_submitted
      WHERE location_id = ANY($1::text[])
        AND created_date >= $2::date AND created_date < $3::date`,
    [locationIds, start, end]
  );
  return num(rows[0]?.total);
}

async function countLsaLeads(
  customerIds: string[],
  start: string,
  end: string
): Promise<number> {
  if (customerIds.length === 0) return 0;
  const rows = await magnetQuery<AnyRow>(
    `SELECT COUNT(*)::int AS total
       FROM lsa_leads
      WHERE customer_id = ANY($1::text[])
        AND date >= $2::timestamp AND date < $3::timestamp`,
    [customerIds, start, end]
  );
  return num(rows[0]?.total);
}

async function countGhlCalls(
  locationIds: string[],
  start: string,
  end: string
): Promise<number> {
  if (locationIds.length === 0) return 0;
  const rows = await magnetQuery<AnyRow>(
    `SELECT COUNT(*)::int AS total
       FROM ghl_calls_all_subaccounts
      WHERE location_id = ANY($1::text[])
        AND event_time >= $2::timestamp AND event_time < $3::timestamp`,
    [locationIds, start, end]
  );
  return num(rows[0]?.total);
}

async function sumGaSessions(
  clientIds: number[],
  start: string,
  end: string
): Promise<number> {
  if (clientIds.length === 0) return 0;
  const rows = await magnetQuery<AnyRow>(
    `SELECT COALESCE(SUM(sessions), 0)::bigint AS total
       FROM ga_sessions_by_channel
      WHERE id_client = ANY($1::int[])
        AND date >= $2::date AND date < $3::date`,
    [clientIds, start, end]
  );
  return num(rows[0]?.total);
}

async function sumGscClicks(
  clientIds: number[],
  start: string,
  end: string
): Promise<{ clicks: number; impressions: number }> {
  if (clientIds.length === 0) return { clicks: 0, impressions: 0 };
  const rows = await magnetQuery<AnyRow>(
    `SELECT COALESCE(SUM(clicks), 0)::bigint AS clicks,
            COALESCE(SUM(impressions), 0)::bigint AS impressions
       FROM gsc_by_date
      WHERE id_client = ANY($1::int[])
        AND date >= $2::date AND date < $3::date`,
    [clientIds, start, end]
  );
  return { clicks: num(rows[0]?.clicks), impressions: num(rows[0]?.impressions) };
}

async function leadsByDay(
  locationIds: string[],
  lsaCustomerIds: string[],
  start: string,
  end: string,
  days: number
): Promise<{ date: string; count: number }[]> {
  // Build a continuous date series and left-join the daily counts so empty days show 0.
  const rows = await magnetQuery<AnyRow>(
    `WITH days AS (
       SELECT generate_series($1::date, $2::date - INTERVAL '1 day', INTERVAL '1 day')::date AS d
     ),
     forms AS (
       SELECT created_date AS d, COUNT(*)::int AS c
         FROM ghl_forms_submitted
        WHERE location_id = ANY($3::text[])
          AND created_date >= $1::date AND created_date < $2::date
        GROUP BY created_date
     ),
     lsa AS (
       SELECT date::date AS d, COUNT(*)::int AS c
         FROM lsa_leads
        WHERE customer_id = ANY($4::text[])
          AND date >= $1::timestamp AND date < $2::timestamp
        GROUP BY date::date
     )
     SELECT to_char(days.d, 'YYYY-MM-DD') AS date,
            (COALESCE(forms.c, 0) + COALESCE(lsa.c, 0))::int AS count
       FROM days
       LEFT JOIN forms ON forms.d = days.d
       LEFT JOIN lsa   ON lsa.d   = days.d
      ORDER BY days.d ASC`,
    [start, end, locationIds, lsaCustomerIds]
  );
  // Defensive: ensure exactly `days` buckets even if the DB returns fewer for any reason.
  if (rows.length === days) return rows as { date: string; count: number }[];
  return rows.map((r) => ({ date: String(r.date), count: num(r.count) }));
}

// ── Aggregator used by both /analytics overview and per-project tab ───────────

type ClientKeySet = {
  fbAccountIds: string[];
  googleAdsIds: string[];
  ghlLocationIds: string[];
  lsaCustomerIds: string[];
  idClients: number[];
};

function collectKeys(clients: MagnetClient[]): ClientKeySet {
  const fbAccountIds: string[] = [];
  const googleAdsIds: string[] = [];
  const ghlLocationIds: string[] = [];
  const lsaCustomerIds: string[] = [];
  const idClients: number[] = [];
  for (const c of clients) {
    if (c.fb_account_id) fbAccountIds.push(c.fb_account_id);
    if (c.google_ads_id) googleAdsIds.push(c.google_ads_id);
    if (c.ghl_location_id) ghlLocationIds.push(c.ghl_location_id);
    if (c.lsa_customer_id) lsaCustomerIds.push(c.lsa_customer_id);
    idClients.push(c.id);
  }
  return { fbAccountIds, googleAdsIds, ghlLocationIds, lsaCustomerIds, idClients };
}

export async function computeKpis(
  clients: MagnetClient[],
  win: WindowRange
): Promise<OverviewKpis> {
  const keys = collectKeys(clients);

  const [
    fbCur, fbPri,
    gaCur, gaPri,
    ghlFormsCur, ghlFormsPri,
    lsaCur, lsaPri,
    callsCur, callsPri,
    sessionsCur, sessionsPri,
    gscCur, gscPri,
    spark,
    gbpTotals,
  ] = await Promise.all([
    sumFbSpend(keys.fbAccountIds, win.currentStart, win.currentEnd),
    sumFbSpend(keys.fbAccountIds, win.priorStart, win.priorEnd),
    sumGoogleAdsCost(keys.googleAdsIds, win.currentStart, win.currentEnd),
    sumGoogleAdsCost(keys.googleAdsIds, win.priorStart, win.priorEnd),
    countGhlForms(keys.ghlLocationIds, win.currentStart, win.currentEnd),
    countGhlForms(keys.ghlLocationIds, win.priorStart, win.priorEnd),
    countLsaLeads(keys.lsaCustomerIds, win.currentStart, win.currentEnd),
    countLsaLeads(keys.lsaCustomerIds, win.priorStart, win.priorEnd),
    countGhlCalls(keys.ghlLocationIds, win.currentStart, win.currentEnd),
    countGhlCalls(keys.ghlLocationIds, win.priorStart, win.priorEnd),
    sumGaSessions(keys.idClients, win.currentStart, win.currentEnd),
    sumGaSessions(keys.idClients, win.priorStart, win.priorEnd),
    sumGscClicks(keys.idClients, win.currentStart, win.currentEnd),
    sumGscClicks(keys.idClients, win.priorStart, win.priorEnd),
    leadsByDay(
      keys.ghlLocationIds,
      keys.lsaCustomerIds,
      win.currentStart,
      win.currentEnd,
      win.days
    ),
    gbpPortfolioTotals(clients, win),
  ]);

  const gbpActCur =
    gbpTotals.current.calls + gbpTotals.current.websiteClicks + gbpTotals.current.directions;
  const gbpActPri =
    gbpTotals.prior.calls + gbpTotals.prior.websiteClicks + gbpTotals.prior.directions;
  const spendCur = fbCur + gaCur;
  const spendPri = fbPri + gaPri;
  const leadsCur = ghlFormsCur + lsaCur;
  const leadsPri = ghlFormsPri + lsaPri;

  return {
    spend: {
      current: spendCur,
      prior: spendPri,
      deltaPct: deltaPct(spendCur, spendPri),
      fb: fbCur,
      google: gaCur,
    },
    leads: {
      current: leadsCur,
      prior: leadsPri,
      deltaPct: deltaPct(leadsCur, leadsPri),
      ghlForms: ghlFormsCur,
      lsa: lsaCur,
    },
    calls: { current: callsCur, prior: callsPri, deltaPct: deltaPct(callsCur, callsPri) },
    sessions: {
      current: sessionsCur,
      prior: sessionsPri,
      deltaPct: deltaPct(sessionsCur, sessionsPri),
    },
    gscClicks: {
      current: gscCur.clicks,
      prior: gscPri.clicks,
      deltaPct: deltaPct(gscCur.clicks, gscPri.clicks),
    },
    gscImpressions: {
      current: gscCur.impressions,
      prior: gscPri.impressions,
      deltaPct: deltaPct(gscCur.impressions, gscPri.impressions),
    },
    gbpActions: {
      current: gbpActCur,
      prior: gbpActPri,
      deltaPct: deltaPct(gbpActCur, gbpActPri),
      hasData: gbpTotals.hasData,
    },
    leadsByDay: spark,
  };
}

// ── Per-client table rows (used in overview) ──────────────────────────────────

export async function computeClientRows(
  clients: MagnetClient[],
  win: WindowRange
): Promise<Omit<ClientRow, "projectId" | "projectName">[]> {
  // Aggregate per client in a single fan-out. For simplicity (and bounded
  // client counts in the dozens), we issue 4 grouped queries.
  const idClients = clients.map((c) => c.id);
  const fbIds = clients.map((c) => c.fb_account_id).filter((v): v is string => !!v);
  const gaIds = clients.map((c) => c.google_ads_id).filter((v): v is string => !!v);
  const ghlIds = clients.map((c) => c.ghl_location_id).filter((v): v is string => !!v);
  const lsaIds = clients.map((c) => c.lsa_customer_id).filter((v): v is string => !!v);

  // Map external ids → magnet client id for joining results back.
  const byFb = new Map<string, number>();
  const byGa = new Map<string, number>();
  const byGhl = new Map<string, number>();
  const byLsa = new Map<string, number>();
  for (const c of clients) {
    if (c.fb_account_id) byFb.set(c.fb_account_id, c.id);
    if (c.google_ads_id) byGa.set(c.google_ads_id, c.id);
    if (c.ghl_location_id) byGhl.set(c.ghl_location_id, c.id);
    if (c.lsa_customer_id) byLsa.set(c.lsa_customer_id, c.id);
  }

  const [fbRows, gaRows, ghlRows, lsaRows, gaSessionRows, gscRows] = await Promise.all([
    fbIds.length === 0
      ? Promise.resolve<AnyRow[]>([])
      : magnetQuery<AnyRow>(
          `SELECT account_id, COALESCE(SUM(spend), 0) AS spend
             FROM fb_ads
            WHERE account_id = ANY($1::text[])
              AND date >= $2::date AND date < $3::date
            GROUP BY account_id`,
          [fbIds, win.currentStart, win.currentEnd]
        ),
    gaIds.length === 0
      ? Promise.resolve<AnyRow[]>([])
      : magnetQuery<AnyRow>(
          `SELECT customer_id, COALESCE(SUM(cost), 0) AS spend
             FROM google_ads
            WHERE customer_id = ANY($1::text[])
              AND date >= $2::date AND date < $3::date
            GROUP BY customer_id`,
          [gaIds, win.currentStart, win.currentEnd]
        ),
    ghlIds.length === 0
      ? Promise.resolve<AnyRow[]>([])
      : magnetQuery<AnyRow>(
          `SELECT location_id, COUNT(*)::int AS leads
             FROM ghl_forms_submitted
            WHERE location_id = ANY($1::text[])
              AND created_date >= $2::date AND created_date < $3::date
            GROUP BY location_id`,
          [ghlIds, win.currentStart, win.currentEnd]
        ),
    lsaIds.length === 0
      ? Promise.resolve<AnyRow[]>([])
      : magnetQuery<AnyRow>(
          `SELECT customer_id, COUNT(*)::int AS leads
             FROM lsa_leads
            WHERE customer_id = ANY($1::text[])
              AND date >= $2::timestamp AND date < $3::timestamp
            GROUP BY customer_id`,
          [lsaIds, win.currentStart, win.currentEnd]
        ),
    idClients.length === 0
      ? Promise.resolve<AnyRow[]>([])
      : magnetQuery<AnyRow>(
          `SELECT id_client, COALESCE(SUM(sessions), 0)::bigint AS sessions
             FROM ga_sessions_by_channel
            WHERE id_client = ANY($1::int[])
              AND date >= $2::date AND date < $3::date
            GROUP BY id_client`,
          [idClients, win.currentStart, win.currentEnd]
        ),
    idClients.length === 0
      ? Promise.resolve<AnyRow[]>([])
      : magnetQuery<AnyRow>(
          `SELECT id_client, COALESCE(SUM(clicks), 0)::bigint AS clicks
             FROM gsc_by_date
            WHERE id_client = ANY($1::int[])
              AND date >= $2::date AND date < $3::date
            GROUP BY id_client`,
          [idClients, win.currentStart, win.currentEnd]
        ),
  ]);

  const totals = new Map<
    number,
    { spend: number; leads: number; sessions: number; gscClicks: number }
  >();
  const ensure = (id: number) => {
    let t = totals.get(id);
    if (!t) {
      t = { spend: 0, leads: 0, sessions: 0, gscClicks: 0 };
      totals.set(id, t);
    }
    return t;
  };

  for (const r of fbRows) {
    const id = byFb.get(String(r.account_id));
    if (id) ensure(id).spend += num(r.spend);
  }
  for (const r of gaRows) {
    const id = byGa.get(String(r.customer_id));
    if (id) ensure(id).spend += num(r.spend);
  }
  for (const r of ghlRows) {
    const id = byGhl.get(String(r.location_id));
    if (id) ensure(id).leads += num(r.leads);
  }
  for (const r of lsaRows) {
    const id = byLsa.get(String(r.customer_id));
    if (id) ensure(id).leads += num(r.leads);
  }
  for (const r of gaSessionRows) {
    const id = Number(r.id_client);
    if (Number.isFinite(id)) ensure(id).sessions += num(r.sessions);
  }
  for (const r of gscRows) {
    const id = Number(r.id_client);
    if (Number.isFinite(id)) ensure(id).gscClicks += num(r.clicks);
  }

  return clients.map((c) => {
    const t = totals.get(c.id);
    return {
      magnetClientId: c.id,
      businessName: c.business_name ?? c.client_name ?? `Client ${c.id}`,
      clientName: c.client_name,
      spend: t?.spend ?? 0,
      leads: t?.leads ?? 0,
      sessions: t?.sessions ?? 0,
      gscClicks: t?.gscClicks ?? 0,
    };
  });
}
