"use server";

import { getAgencyScope, magnetClientFilter } from "@/lib/agencies/scope";
import { revalidatePath } from "next/cache";
import { auth } from "@/lib/auth";
import prisma from "@/lib/prisma";
import { releasePortalUsersOnClientChange, snapshotProjectClients } from "@/lib/agencies/portal-access";
import { requireAdminOrManager } from "@/lib/agents/auth";

/** Access scope for the analytics surface.
 *  - `admin`  — full portfolio access (ADMIN / MANAGER)
 *  - `client` — restricted to a specific set of magnet client IDs derived
 *               from the projects this user is a client of */
type AnalyticsAccess =
  | { kind: "admin"; role: "ADMIN" | "MANAGER" }
  | { kind: "client"; magnetClientIds: number[] };

/** Resolve what the current user is allowed to see on `/analytics`.
 *
 *  ADMIN / MANAGER → full portfolio (same as `requireAdminOrManager()`).
 *  CLIENT → limited to the magnet clients of any project that lists them
 *  in `clientUsers`. The set may be empty (e.g. a CLIENT user whose
 *  project hasn't been wired to a magnet client yet); callers should
 *  treat the empty case as "no analytics available."
 *  Other roles → throws Forbidden. */
async function requireAnalyticsAccess(): Promise<AnalyticsAccess> {
  const session = await auth();
  if (!session?.user?.id) throw new Error("Unauthorized");
  const user = await prisma.user.findUnique({
    where: { id: session.user.id },
    select: { role: true },
  });
  const role = user?.role ?? "";
  if (role === "ADMIN" || role === "MANAGER") {
    return { kind: "admin", role: role as "ADMIN" | "MANAGER" };
  }
  if (role === "CLIENT") {
    const projects = await prisma.project.findMany({
      where: { clientUsers: { some: { id: session.user.id } } },
      select: { magnetClientId: true },
    });
    const ids = Array.from(
      new Set(
        projects
          .map((p) => p.magnetClientId)
          .filter((id): id is number => id != null)
      )
    );
    return { kind: "client", magnetClientIds: ids };
  }
  throw new Error("Forbidden");
}

/** Coerce a caller-supplied magnetClientId to one the user is allowed to see.
 *  For admin/manager, the request is honored as-is. For CLIENT users, the
 *  ID must be in their allowed set — otherwise we fall back to the first
 *  allowed ID. Returns null when the user has no analytics scope. */
function effectiveClientId(
  access: AnalyticsAccess,
  requested: number | null | undefined
): number | null {
  if (access.kind === "admin") return requested ?? null;
  const allowed = access.magnetClientIds;
  if (allowed.length === 0) return null;
  if (requested != null && allowed.includes(requested)) return requested;
  return allowed[0];
}
import {
  computeClientRows,
  computeKpis,
  listMagnetClients,
  resolveWindow,
} from "@/lib/magnet/queries";
import {
  buildProjectLookup,
  resolveMagnetClient,
  setProjectMagnetClient,
} from "@/lib/magnet/mapping";
import { isMagnetConfigured } from "@/lib/magnet/db";
import {
  computeDetailedAnalytics,
  emptyDetailedAnalytics,
} from "@/lib/magnet/detailed-queries";
import { magnetQuery } from "@/lib/magnet/db";
import { isPageSpeedConfigured, fetchSiteHealth } from "@/lib/pagespeed/api";
import type { PsiStrategy, SiteHealthResult } from "@/lib/pagespeed/types";
import { buildVisibility, type LlmVisibilityResult } from "@/lib/agents/llm-visibility";
import { isDataForSeoConfigured } from "@/lib/dataforseo/client";
import { buildRankTracker, type RankTrackerResult } from "@/lib/dataforseo/rank-tracker";
import { buildBacklinks, type BacklinksResult } from "@/lib/dataforseo/backlinks";
import { readSnapshot, writeSnapshot } from "@/lib/analytics-snapshots";
import type { SiteHealthData } from "@/lib/pagespeed/types";
import type { RankTrackerData } from "@/lib/dataforseo/rank-tracker";
import type { BacklinksData } from "@/lib/dataforseo/backlinks";
import type { LlmVisibilityData } from "@/lib/agents/llm-visibility";
import {
  computeOverallAnalysis,
  computeClientHeadline,
  emptyOverallAnalysis,
} from "@/lib/magnet/analysis";
import {
  computeClientHealth,
  emptyClientHealth,
} from "@/lib/magnet/health-score";
import type {
  AnalyticsWindow,
  ClientRow,
  CustomRange,
  OverviewKpis,
} from "@/lib/magnet/types";
import type { DetailedAnalytics } from "@/lib/magnet/detailed-types";
import type {
  ClientHealth,
  NarrativeBullet,
  OverallAnalysis,
} from "@/lib/magnet/analysis-types";

/**
 * The analytics clients a request covers. One client when asked for one, even
 * a cancelled one, otherwise every active client, all within the agency the
 * switcher is on. CLIENT users only ever get their own client: with none linked
 * they get nothing, never the whole portfolio.
 */
async function clientsInView(access: AnalyticsAccess, clientId: number | null | undefined) {
  if (access.kind === "client" && clientId == null) return { clients: [], agencyEmpty: true };
  const all = await listMagnetClients();
  const inAgency = access.kind === "client" ? null : await magnetClientFilter(await getAgencyScope());
  const visible = inAgency ? all.filter((c) => inAgency(c.id)) : all;
  const clients =
    clientId != null
      ? visible.filter((c) => c.id === clientId)
      : visible.filter((c) => c.client_status !== false);
  return { clients, agencyEmpty: !!inAgency && clients.length === 0 };
}

export type AnalyticsOverview = {
  configured: boolean;
  window: AnalyticsWindow;
  windowLabel: string;
  kpis: OverviewKpis;
  clients: ClientRow[];
  /** Magnet clients with no project linked yet — surfaced as a banner CTA for admins. */
  unlinkedClientCount: number;
  /** The switcher's agency has no analytics clients to show. */
  agencyEmpty?: boolean;
};

export type ProjectAnalytics =
  | {
      linked: true;
      configured: boolean;
      window: AnalyticsWindow;
      windowLabel: string;
      kpis: OverviewKpis;
      detailed: DetailedAnalytics;
      magnetClient: {
        id: number;
        businessName: string;
        clientName: string | null;
        website: string | null;
      };
      /** Per-platform connection flags derived from the magnet `clients`
       *  row. Used by the source navbar to hide unconnected platforms and
       *  by the By-Source grid to render a "Not connected" placeholder
       *  instead of zeros. */
      links: PlatformLinks;
    }
  | { linked: false; configured: boolean; reason: "not-configured" | "no-match" };

export type DetailedAnalyticsResult = {
  configured: boolean;
  window: AnalyticsWindow;
  windowLabel: string;
  detailed: DetailedAnalytics;
};

export type OverallAnalysisResult = {
  configured: boolean;
  window: AnalyticsWindow;
  windowLabel: string;
  analysis: OverallAnalysis;
};

export type ClientHealthResult = {
  configured: boolean;
  window: AnalyticsWindow;
  windowLabel: string;
  health: ClientHealth;
};

const LABELS: Record<AnalyticsWindow, string> = {
  "7d": "Last 7 days",
  "30d": "Last 30 days",
  mtd: "Month to date",
  custom: "Custom range",
};

function coerceWindow(v: unknown): AnalyticsWindow {
  return v === "7d" || v === "30d" || v === "mtd" || v === "custom" ? v : "30d";
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

function sanitizeCustom(range: CustomRange | undefined): CustomRange | undefined {
  if (!range) return undefined;
  if (!ISO_DATE.test(range.start) || !ISO_DATE.test(range.end)) return undefined;
  if (range.end < range.start) return { start: range.end, end: range.start };
  return { start: range.start, end: range.end };
}

function customLabel(range: CustomRange): string {
  return `${range.start} → ${range.end}`;
}

// ── Overview ──────────────────────────────────────────────────────────────────

/**
 * Lightweight KPI fetch for the Home page — auth-gated only (any signed-in
 * user can see it, no admin/manager requirement). Returns the headline KPIs
 * plus the SEO-weighted narrative bullets ("Headline Read") for the last
 * 30 days. No client rows / winners / needs-attention — those stay on the
 * dedicated /analytics page.
 */
export type HomeAnalyticsScope = "global" | "client" | "client-empty" | "agency-empty";

export async function getHomeAnalyticsKpis(): Promise<{
  configured: boolean;
  scope: HomeAnalyticsScope;
  windowLabel: string;
  kpis: OverviewKpis;
  analysis: OverallAnalysis;
  headline: NarrativeBullet[];
}> {
  const session = await auth();
  const fallbackLabel = LABELS["30d"];
  const emptyResult = {
    configured: false,
    scope: "global" as HomeAnalyticsScope,
    windowLabel: fallbackLabel,
    kpis: emptyKpis(30),
    analysis: emptyOverallAnalysis(fallbackLabel),
    headline: [] as NarrativeBullet[],
  };

  if (!session?.user?.id) return emptyResult;

  const user = await prisma.user.findUnique({
    where: { id: session.user.id },
    select: { role: true },
  });
  if (!user) return emptyResult;

  const range = resolveWindow("30d", new Date());

  if (!isMagnetConfigured()) {
    return {
      ...emptyResult,
      kpis: emptyKpis(range.days),
    };
  }

  const allClients = await listMagnetClients();
  const activeClients = allClients.filter((c) => c.client_status !== false);

  // CLIENT users: scope to magnet clients linked through ProjectClients.
  if (user.role === "CLIENT") {
    const linkedProjects = await prisma.project.findMany({
      where: { clientUsers: { some: { id: session.user.id } } },
      select: { magnetClientId: true },
    });
    const linkedIds = new Set(
      linkedProjects
        .map((p) => p.magnetClientId)
        .filter((id): id is number => id != null)
    );
    const scoped = activeClients.filter((c) => linkedIds.has(c.id));

    if (scoped.length === 0) {
      return {
        configured: true,
        scope: "client-empty",
        windowLabel: fallbackLabel,
        kpis: emptyKpis(range.days),
        analysis: emptyOverallAnalysis(fallbackLabel),
        headline: [],
      };
    }

    const projectLookup = await buildProjectLookup(scoped.map((c) => c.id));
    const [kpis, health] = await Promise.all([
      computeKpis(scoped, range),
      computeClientHealth(scoped, range, fallbackLabel, projectLookup),
    ]);
    const headline = computeClientHeadline(health.rows, fallbackLabel);

    return {
      configured: true,
      scope: "client",
      windowLabel: fallbackLabel,
      kpis,
      analysis: emptyOverallAnalysis(fallbackLabel),
      headline,
    };
  }

  // ADMIN / MANAGER / MEMBER — the whole portfolio, or the switcher's agency.
  const inAgency = await magnetClientFilter(await getAgencyScope());
  const clients = inAgency ? activeClients.filter((c) => inAgency(c.id)) : activeClients;
  if (clients.length === 0 && inAgency) {
    return {
      configured: true,
      scope: "agency-empty",
      windowLabel: fallbackLabel,
      kpis: emptyKpis(range.days),
      analysis: emptyOverallAnalysis(fallbackLabel),
      headline: [],
    };
  }

  const projectLookup = await buildProjectLookup(clients.map((c) => c.id));
  const [kpis, analysis] = await Promise.all([
    computeKpis(clients, range),
    computeOverallAnalysis(clients, range, fallbackLabel, projectLookup),
  ]);

  return {
    configured: true,
    scope: "global",
    windowLabel: fallbackLabel,
    kpis,
    analysis,
    headline: [],
  };
}

export async function getAnalyticsOverview(
  windowKey: AnalyticsWindow = "30d",
  customRange?: CustomRange,
  magnetClientId?: number | null
): Promise<AnalyticsOverview> {
  const access = await requireAnalyticsAccess();
  // CLIENT users are always pinned to one of their own client IDs.
  const scopedClientId = effectiveClientId(access, magnetClientId);

  const window = coerceWindow(windowKey);
  const custom = sanitizeCustom(customRange);
  // Fall back to 30d if window is "custom" but no valid range was provided.
  const effectiveWindow: AnalyticsWindow = window === "custom" && !custom ? "30d" : window;
  const range = resolveWindow(effectiveWindow, new Date(), custom);
  const windowLabel =
    effectiveWindow === "custom" && custom ? customLabel(custom) : LABELS[effectiveWindow];

  if (!isMagnetConfigured()) {
    return {
      configured: false,
      window: effectiveWindow,
      windowLabel,
      kpis: emptyKpis(range.days),
      clients: [],
      unlinkedClientCount: 0,
    };
  }

  // When filtering to a specific client, skip the active filter so even
  // archived clients can be inspected on demand.
  const { clients: activeClients, agencyEmpty } = await clientsInView(access, scopedClientId);
  if (agencyEmpty) {
    return {
      configured: true,
      window: effectiveWindow,
      windowLabel,
      kpis: emptyKpis(range.days),
      clients: [],
      unlinkedClientCount: 0,
      agencyEmpty: true,
    };
  }

  const [kpis, rows, projectLookup] = await Promise.all([
    computeKpis(activeClients, range),
    computeClientRows(activeClients, range),
    buildProjectLookup(activeClients.map((c) => c.id)),
  ]);

  const clients: ClientRow[] = rows
    .map((r) => {
      const proj = projectLookup.get(r.magnetClientId);
      return {
        ...r,
        projectId: proj?.projectId ?? null,
        projectName: proj?.projectName ?? null,
      };
    })
    .sort((a, b) => b.spend - a.spend || b.leads - a.leads);

  const unlinkedClientCount = clients.filter((c) => !c.projectId).length;

  return {
    configured: true,
    window: effectiveWindow,
    windowLabel,
    kpis,
    clients,
    unlinkedClientCount,
  };
}

// ── Per-project ───────────────────────────────────────────────────────────────

export async function getProjectAnalytics(
  projectId: string,
  windowKey: AnalyticsWindow = "30d"
): Promise<ProjectAnalytics> {
  const session = await auth();
  if (!session?.user?.id) throw new Error("Unauthorized");

  const project = await prisma.project.findUnique({
    where: { id: projectId },
    select: {
      id: true,
      name: true,
      magnetClientId: true,
      ownerId: true,
      members: { select: { id: true } },
    },
  });
  if (!project) throw new Error("Project not found");

  const user = await prisma.user.findUnique({
    where: { id: session.user.id },
    select: { role: true },
  });
  const role = user?.role ?? "";
  const privileged = role === "ADMIN" || role === "MANAGER";
  const isMember =
    project.ownerId === session.user.id ||
    project.members.some((m) => m.id === session.user.id);
  if (!privileged && !isMember) throw new Error("Forbidden");

  const window = coerceWindow(windowKey);
  const range = resolveWindow(window);

  if (!isMagnetConfigured()) {
    return { linked: false, configured: false, reason: "not-configured" };
  }

  const resolved = await resolveMagnetClient({
    id: project.id,
    name: project.name,
    magnetClientId: project.magnetClientId,
  });
  if (!resolved.linked) {
    return { linked: false, configured: true, reason: "no-match" };
  }

  const businessName = resolved.magnetClient.business_name ?? project.name;
  const [kpis, detailed] = await Promise.all([
    computeKpis([resolved.magnetClient], range),
    computeDetailedAnalytics([resolved.magnetClient], range, businessName),
  ]);
  const mc = resolved.magnetClient;
  const links: PlatformLinks = {
    fb: hasId(mc.fb_account_id),
    googleAds: hasId(mc.google_ads_id),
    lsa: hasId(mc.lsa_customer_id),
    ghl: hasId(mc.ghl_location_id),
    ga: hasId(mc.ga_id),
    gsc: hasId(mc.website),
    gbp: hasId(mc.gbp_location_ids),
    // Geogrid / AdviceLocal aren't required by the source navbar — those
    // columns aren't on the MagnetClient projection used here, so we leave
    // them false. The dedicated Local Presence fetch fills them in.
    geogrid: false,
    adviceLocal: false,
  };
  return {
    linked: true,
    configured: true,
    window,
    windowLabel: LABELS[window],
    kpis,
    detailed,
    magnetClient: {
      id: mc.id,
      businessName,
      clientName: mc.client_name,
      website: mc.website,
    },
    links,
  };
}

// Detailed cross-client analytics — fetched separately from the overview KPIs
// so the headline cards can hydrate fast and the heavy per-platform breakdown
// streams in via the client-side window toggle. ADMIN/MANAGER only.

export async function getDetailedOverview(
  windowKey: AnalyticsWindow = "30d",
  customRange?: CustomRange,
  magnetClientId?: number | null
): Promise<DetailedAnalyticsResult> {
  const access = await requireAnalyticsAccess();
  const scopedClientId = effectiveClientId(access, magnetClientId);

  const window = coerceWindow(windowKey);
  const custom = sanitizeCustom(customRange);
  const effectiveWindow: AnalyticsWindow = window === "custom" && !custom ? "30d" : window;
  const range = resolveWindow(effectiveWindow, new Date(), custom);
  const windowLabel =
    effectiveWindow === "custom" && custom ? customLabel(custom) : LABELS[effectiveWindow];

  if (!isMagnetConfigured()) {
    return {
      configured: false,
      window: effectiveWindow,
      windowLabel,
      detailed: emptyDetailedAnalytics("All clients"),
    };
  }

  const { clients: activeClients, agencyEmpty } = await clientsInView(access, scopedClientId);
  if (agencyEmpty) {
    return {
      configured: true,
      window: effectiveWindow,
      windowLabel,
      detailed: emptyDetailedAnalytics("All clients"),
    };
  }
  const label =
    scopedClientId != null
      ? activeClients[0]?.business_name ??
        activeClients[0]?.client_name ??
        `Client #${scopedClientId}`
      : "All clients";
  const detailed = await computeDetailedAnalytics(activeClients, range, label);

  return {
    configured: true,
    window: effectiveWindow,
    windowLabel,
    detailed,
  };
}

// ── Overall analysis (winners, needs-attention, narrative) ───────────────────

export async function getOverallAnalysis(
  windowKey: AnalyticsWindow = "30d",
  customRange?: CustomRange,
  magnetClientId?: number | null
): Promise<OverallAnalysisResult> {
  // Cross-client narrative is an admin/manager surface — CLIENT users get
  // an empty result so the UI's optional rendering path stays happy
  // without leaking portfolio insights.
  const access = await requireAnalyticsAccess();
  if (access.kind === "client") {
    const window = coerceWindow(windowKey);
    const custom = sanitizeCustom(customRange);
    const effectiveWindow: AnalyticsWindow = window === "custom" && !custom ? "30d" : window;
    const windowLabel =
      effectiveWindow === "custom" && custom ? customLabel(custom) : LABELS[effectiveWindow];
    return {
      configured: isMagnetConfigured(),
      window: effectiveWindow,
      windowLabel,
      analysis: emptyOverallAnalysis(windowLabel),
    };
  }

  const window = coerceWindow(windowKey);
  const custom = sanitizeCustom(customRange);
  const effectiveWindow: AnalyticsWindow = window === "custom" && !custom ? "30d" : window;
  const range = resolveWindow(effectiveWindow, new Date(), custom);
  const windowLabel =
    effectiveWindow === "custom" && custom ? customLabel(custom) : LABELS[effectiveWindow];

  if (!isMagnetConfigured()) {
    return {
      configured: false,
      window: effectiveWindow,
      windowLabel,
      analysis: emptyOverallAnalysis(windowLabel),
    };
  }

  const { clients: activeClients, agencyEmpty } = await clientsInView(access, magnetClientId);
  if (agencyEmpty) {
    return {
      configured: true,
      window: effectiveWindow,
      windowLabel,
      analysis: emptyOverallAnalysis(windowLabel),
    };
  }

  const projectLookup = await buildProjectLookup(activeClients.map((c) => c.id));
  const analysis = await computeOverallAnalysis(
    activeClients,
    range,
    windowLabel,
    projectLookup
  );

  return {
    configured: true,
    window: effectiveWindow,
    windowLabel,
    analysis,
  };
}

// ── Client Health (composite score + tier) ───────────────────────────────────

export async function getClientHealth(
  windowKey: AnalyticsWindow = "30d",
  customRange?: CustomRange,
  magnetClientId?: number | null
): Promise<ClientHealthResult> {
  // Portfolio health rollup — CLIENT users have no portfolio to surface, so
  // we return empty instead of throwing. The UI already hides this section
  // when filtering to a single client.
  const access = await requireAnalyticsAccess();
  if (access.kind === "client") {
    const window = coerceWindow(windowKey);
    const custom = sanitizeCustom(customRange);
    const effectiveWindow: AnalyticsWindow = window === "custom" && !custom ? "30d" : window;
    const windowLabel =
      effectiveWindow === "custom" && custom ? customLabel(custom) : LABELS[effectiveWindow];
    return {
      configured: isMagnetConfigured(),
      window: effectiveWindow,
      windowLabel,
      health: emptyClientHealth(windowLabel),
    };
  }

  const window = coerceWindow(windowKey);
  const custom = sanitizeCustom(customRange);
  const effectiveWindow: AnalyticsWindow = window === "custom" && !custom ? "30d" : window;
  const range = resolveWindow(effectiveWindow, new Date(), custom);
  const windowLabel =
    effectiveWindow === "custom" && custom ? customLabel(custom) : LABELS[effectiveWindow];

  if (!isMagnetConfigured()) {
    return {
      configured: false,
      window: effectiveWindow,
      windowLabel,
      health: emptyClientHealth(windowLabel),
    };
  }

  const { clients: activeClients, agencyEmpty } = await clientsInView(access, magnetClientId);
  if (agencyEmpty) {
    return {
      configured: true,
      window: effectiveWindow,
      windowLabel,
      health: emptyClientHealth(windowLabel),
    };
  }
  const projectLookup = await buildProjectLookup(activeClients.map((c) => c.id));
  const health = await computeClientHealth(
    activeClients,
    range,
    windowLabel,
    projectLookup
  );

  return {
    configured: true,
    window: effectiveWindow,
    windowLabel,
    health,
  };
}

// ── Local presence (geogrid embeds + AdviceLocal) ────────────────────────────

export type GeogridLink = { label: string; url: string };

/**
 * Which platforms have an ID set on this magnet client. The dashboard uses
 * these flags to hide entire platform sections that aren't connected at all
 * (vs. connected-but-quiet windows, which still render). All false on the
 * all-clients view since linkedness is per-client.
 */
export type PlatformLinks = {
  fb: boolean;
  googleAds: boolean;
  lsa: boolean;
  ghl: boolean;
  ga: boolean;
  /** GSC has no dedicated column — it's keyed off the client's website. */
  gsc: boolean;
  gbp: boolean;
  geogrid: boolean;
  adviceLocal: boolean;
};

export type LocalPresence = {
  configured: boolean;
  geogridLinks: GeogridLink[];
  adviceLocalLink: string | null;
  links: PlatformLinks;
};

const NO_LINKS: PlatformLinks = {
  fb: false,
  googleAds: false,
  lsa: false,
  ghl: false,
  ga: false,
  gsc: false,
  gbp: false,
  geogrid: false,
  adviceLocal: false,
};

function hasId(v: string | null | undefined): boolean {
  return typeof v === "string" && v.trim().length > 0;
}

/**
 * Fetches the per-client embed URLs we surface in the Detailed report plus
 * the link flags used to hide unconnected platforms.
 * `geogrid_links` is stored as a JSON string in the magnet DB — either an
 * `{ "<label>": "<url>" }` object (preferred) or an array of bare URLs. We
 * tolerate both shapes plus malformed JSON (silently degrades to []).
 */
export async function getClientLocalPresence(
  magnetClientId: number
): Promise<LocalPresence> {
  const access = await requireAnalyticsAccess();
  // CLIENT users can only inspect a magnet client they're attached to.
  if (
    access.kind === "client" &&
    !access.magnetClientIds.includes(magnetClientId)
  ) {
    throw new Error("Forbidden: client not in your scope.");
  }
  if (!isMagnetConfigured()) {
    return {
      configured: false,
      geogridLinks: [],
      adviceLocalLink: null,
      links: NO_LINKS,
    };
  }

  const rows = await magnetQuery<{
    geogrid_links: string | null;
    advice_local_link: string | null;
    fb_account_id: string | null;
    google_ads_id: string | null;
    lsa_customer_id: string | null;
    ghl_location_id: string | null;
    ga_id: string | null;
    website: string | null;
    geogrids: string | null;
    gbp_location_ids: string | null;
  }>(
    `SELECT geogrid_links, advice_local_link,
            fb_account_id, google_ads_id, lsa_customer_id,
            ghl_location_id, ga_id, website, geogrids, gbp_location_ids
       FROM clients WHERE id = $1 LIMIT 1`,
    [magnetClientId]
  );
  const row = rows[0];
  if (!row) {
    return {
      configured: true,
      geogridLinks: [],
      adviceLocalLink: null,
      links: NO_LINKS,
    };
  }

  const geogridLinks = parseGeogridLinks(row.geogrid_links);
  const adviceLocalLink = normalizeUrl(row.advice_local_link);
  const links: PlatformLinks = {
    fb: hasId(row.fb_account_id),
    googleAds: hasId(row.google_ads_id),
    lsa: hasId(row.lsa_customer_id),
    ghl: hasId(row.ghl_location_id),
    ga: hasId(row.ga_id),
    gsc: hasId(row.website),
    gbp: hasId(row.gbp_location_ids),
    geogrid: geogridLinks.length > 0 || hasId(row.geogrids),
    adviceLocal: !!adviceLocalLink,
  };

  return {
    configured: true,
    geogridLinks,
    adviceLocalLink,
    links,
  };
}

/** Site Health (Core Web Vitals via PageSpeed) for a single client. Resolves
 *  the client's website from the magnet DB, then runs PageSpeed (mobile,
 *  cached). Single-client only — driven by the on-demand SiteHealthView panel. */
export async function getSiteHealth(
  magnetClientId: number,
  strategy: PsiStrategy = "mobile",
  opts?: { refresh?: boolean }
): Promise<SiteHealthResult> {
  const access = await requireAnalyticsAccess();
  if (
    access.kind === "client" &&
    !access.magnetClientIds.includes(magnetClientId)
  ) {
    throw new Error("Forbidden: client not in your scope.");
  }
  if (!isMagnetConfigured()) {
    return { configured: false, reason: "magnet-missing" };
  }
  if (!isPageSpeedConfigured()) {
    return { configured: false, reason: "env-missing" };
  }

  // Serve the saved snapshot unless a refresh was requested — the paid/slow API
  // only runs on refresh or the first-ever open (auto-run) per client+strategy.
  if (!opts?.refresh) {
    const snap = await readSnapshot<SiteHealthData>(magnetClientId, "site-health", strategy);
    if (snap) {
      return { configured: true, ...snap.payload, fetchedAt: snap.fetchedAt.toISOString() };
    }
  }

  const rows = await magnetQuery<{ website: string | null }>(
    `SELECT website FROM clients WHERE id = $1 LIMIT 1`,
    [magnetClientId]
  );
  const website = rows[0]?.website?.trim();
  if (!website) {
    return { configured: false, reason: "no-website" };
  }

  const data = await fetchSiteHealth(website, strategy, { bypassCache: true });
  const fetchedAt = await writeSnapshot(magnetClientId, "site-health", strategy, data);
  return { configured: true, ...data, fetchedAt: fetchedAt.toISOString() };
}

/** AI Visibility for a single client — asks LLMs consumer discovery questions
 *  and checks whether the brand appears. Reuses the agents-module LLM keys.
 *  Single-client only; driven by the on-demand LlmVisibilityView panel. */
export async function getLlmVisibility(
  magnetClientId: number,
  opts?: { refresh?: boolean }
): Promise<LlmVisibilityResult> {
  const access = await requireAnalyticsAccess();
  if (
    access.kind === "client" &&
    !access.magnetClientIds.includes(magnetClientId)
  ) {
    throw new Error("Forbidden: client not in your scope.");
  }
  if (!isMagnetConfigured()) {
    return { configured: false, reason: "magnet-missing" };
  }

  if (!opts?.refresh) {
    const snap = await readSnapshot<LlmVisibilityData>(magnetClientId, "llm-visibility");
    if (snap) {
      return { configured: true, ...snap.payload, fetchedAt: snap.fetchedAt.toISOString() };
    }
  }

  const rows = await magnetQuery<{
    business_name: string | null;
    website: string | null;
    services: string | null;
  }>(
    `SELECT business_name, website, services FROM clients WHERE id = $1 LIMIT 1`,
    [magnetClientId]
  );
  const row = rows[0];
  if (!row || (!row.business_name && !row.website)) {
    return { configured: false, reason: "no-website" };
  }

  try {
    const data = await buildVisibility(
      {
        id: magnetClientId,
        businessName: row.business_name,
        website: row.website,
        services: row.services,
      },
      { bypassCache: true, nowIso: new Date().toISOString() }
    );
    const fetchedAt = await writeSnapshot(magnetClientId, "llm-visibility", "", data);
    return { configured: true, ...data, fetchedAt: fetchedAt.toISOString() };
  } catch {
    // Thrown when no LLM provider key is configured anywhere.
    return { configured: false, reason: "no-llm" };
  }
}

/** Rank Tracker for a single client — live SERP positions for the client's top
 *  GSC queries via DataForSEO. Single-client only; on-demand panel. */
export async function getRankTracker(
  magnetClientId: number,
  opts?: { refresh?: boolean }
): Promise<RankTrackerResult> {
  const access = await requireAnalyticsAccess();
  if (
    access.kind === "client" &&
    !access.magnetClientIds.includes(magnetClientId)
  ) {
    throw new Error("Forbidden: client not in your scope.");
  }
  if (!isMagnetConfigured()) return { configured: false, reason: "magnet-missing" };
  if (!isDataForSeoConfigured()) return { configured: false, reason: "no-key" };

  if (!opts?.refresh) {
    const snap = await readSnapshot<RankTrackerData>(magnetClientId, "rank-tracker");
    if (snap) {
      return { configured: true, ...snap.payload, fetchedAt: snap.fetchedAt.toISOString() };
    }
  }

  const clientRows = await magnetQuery<{ website: string | null }>(
    `SELECT website FROM clients WHERE id = $1 LIMIT 1`,
    [magnetClientId]
  );
  const website = clientRows[0]?.website?.trim();
  if (!website) return { configured: false, reason: "no-website" };

  const kwRows = await magnetQuery<{ query: string }>(
    `SELECT query, SUM(impressions) AS imp
       FROM google_search_console
      WHERE id_client = $1
        AND date >= (CURRENT_DATE - INTERVAL '30 days')
        AND query IS NOT NULL AND query <> ''
      GROUP BY query
      ORDER BY imp DESC
      LIMIT 15`,
    [magnetClientId]
  );
  const keywords = kwRows.map((r) => r.query);
  if (keywords.length === 0) return { configured: false, reason: "no-keywords" };

  const data = await buildRankTracker(website, keywords, {
    bypassCache: true,
    cacheKey: magnetClientId,
  });
  const fetchedAt = await writeSnapshot(magnetClientId, "rank-tracker", "", data);
  return { configured: true, ...data, fetchedAt: fetchedAt.toISOString() };
}

/** Backlink profile / domain authority for a single client via DataForSEO.
 *  Single-client only; on-demand panel. */
export async function getBacklinks(
  magnetClientId: number,
  opts?: { refresh?: boolean }
): Promise<BacklinksResult> {
  const access = await requireAnalyticsAccess();
  if (
    access.kind === "client" &&
    !access.magnetClientIds.includes(magnetClientId)
  ) {
    throw new Error("Forbidden: client not in your scope.");
  }
  if (!isMagnetConfigured()) return { configured: false, reason: "magnet-missing" };
  if (!isDataForSeoConfigured()) return { configured: false, reason: "no-key" };

  if (!opts?.refresh) {
    const snap = await readSnapshot<BacklinksData>(magnetClientId, "backlinks");
    if (snap) {
      return { configured: true, ...snap.payload, fetchedAt: snap.fetchedAt.toISOString() };
    }
  }

  const rows = await magnetQuery<{ website: string | null }>(
    `SELECT website FROM clients WHERE id = $1 LIMIT 1`,
    [magnetClientId]
  );
  const website = rows[0]?.website?.trim();
  if (!website) return { configured: false, reason: "no-website" };

  const data = await buildBacklinks(website, {
    bypassCache: true,
    cacheKey: magnetClientId,
  });
  const fetchedAt = await writeSnapshot(magnetClientId, "backlinks", "", data);
  return { configured: true, ...data, fetchedAt: fetchedAt.toISOString() };
}

function parseGeogridLinks(raw: string | null): GeogridLink[] {
  if (!raw) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    // Not JSON — fall back: treat the whole field as a single URL if it
    // looks like one, so legacy rows still render something.
    const url = normalizeUrl(raw);
    return url ? [{ label: "Geogrid", url }] : [];
  }

  if (Array.isArray(parsed)) {
    return parsed
      .map((v, i): GeogridLink | null => {
        if (typeof v === "string") {
          const url = normalizeUrl(v);
          return url ? { label: `Grid ${i + 1}`, url } : null;
        }
        return null;
      })
      .filter((v): v is GeogridLink => v !== null);
  }

  if (parsed && typeof parsed === "object") {
    return Object.entries(parsed as Record<string, unknown>)
      .map(([label, v]): GeogridLink | null => {
        if (typeof v !== "string") return null;
        const url = normalizeUrl(v);
        return url ? { label: label.trim() || url, url } : null;
      })
      .filter((v): v is GeogridLink => v !== null);
  }

  return [];
}

function normalizeUrl(raw: string | null): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  // Bare host like "share.seoutils.app/gb/..." — assume https.
  if (/^[\w.-]+\.[a-z]{2,}/i.test(trimmed)) return `https://${trimmed}`;
  return null;
}

// ── Mutations ────────────────────────────────────────────────────────────────

export async function linkProjectToMagnetClient(
  projectId: string,
  magnetClientId: number | null
): Promise<void> {
  await requireAdminOrManager();
  await setProjectMagnetClient(projectId, magnetClientId);
  // Keep the canonical ClientAccount link in sync with the legacy pointer so
  // the two never drift. When a hub record exists for this magnet client, link
  // it; otherwise clear the hub link.
  const account =
    magnetClientId != null
      ? await prisma.clientAccount.findUnique({
          where: { magnetClientId },
          select: { id: true, agencyId: true },
        })
      : null;
  // A new client (or none): the previous client's portal users lose this
  // project, in the same transaction as the client write.
  await prisma.$transaction(async (tx) => {
    const before = await snapshotProjectClients([projectId], tx);
    await tx.project.update({
      where: { id: projectId },
      // Linking moves the project to its client's agency (composite FK); unlinking keeps its agency.
      data: account ? { clientAccountId: account.id, agencyId: account.agencyId } : { clientAccountId: null },
    });
    await releasePortalUsersOnClientChange(before, tx);
  });
  revalidatePath(`/projects/${projectId}`);
  revalidatePath(`/analytics`);
}

export async function listMagnetClientsForPicker(): Promise<
  { id: number; businessName: string; clientName: string | null }[]
> {
  const access = await requireAnalyticsAccess();
  if (!isMagnetConfigured()) return [];
  const rows = await listMagnetClients();
  // CLIENT users only see their own client(s) in the picker — so the
  // dropdown can't be used to escape their scope.
  const filtered =
    access.kind === "client"
      ? rows.filter((r) => access.magnetClientIds.includes(r.id))
      : rows;
  const inAgency = access.kind === "client" ? null : await magnetClientFilter(await getAgencyScope());
  return filtered.filter((r) => !inAgency || inAgency(r.id)).map((r) => ({
    id: r.id,
    businessName: r.business_name ?? r.client_name ?? `Client ${r.id}`,
    clientName: r.client_name,
  }));
}

// ── Helpers ──────────────────────────────────────────────────────────────────

function emptyKpis(days: number): OverviewKpis {
  const z = { current: 0, prior: 0, deltaPct: null };
  return {
    spend: { ...z, fb: 0, google: 0 },
    leads: { ...z, ghlForms: 0, lsa: 0 },
    calls: { ...z },
    sessions: { ...z },
    gscClicks: { ...z },
    gscImpressions: { ...z },
    gbpActions: { ...z, hasData: false },
    leadsByDay: Array.from({ length: days }, (_, i) => {
      const d = new Date();
      d.setUTCDate(d.getUTCDate() - (days - 1 - i));
      const iso = d.toISOString().slice(0, 10);
      return { date: iso, count: 0 };
    }),
  };
}
