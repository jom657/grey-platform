// Platform health page reader (operator console Task 4). Reads only the
// PlatformIssue table plus a few counts, so it stays fast at 100 agencies:
// one query each for agencies, client counts, open issues, the names of the
// clients shown, and the sender states, plus (only while a platform-level
// problem is open) one or two queries saying which agencies it affects. Lists
// are grouped per agency and kind and capped at GROUP_CAP rows with a "more"
// count.
//
// Platform-level problems (no agency: the grey account, analytics fetch off,
// the analytics store unreadable) count against every agency they affect, and
// show under an agency scope in a "Platform" group (final review I1), so the
// page never reads "All clear" or "OK" for an affected agency.
import prisma from "@/lib/prisma";
import { agencyMayConnect } from "@/lib/agencies/constants";
import { clientEmailStatus } from "@/lib/agencies/client-email-notice";
import { senderStatesForAgencies } from "@/lib/platform/sender";
import { SETUP_KINDS } from "./kinds";

export const GROUP_CAP = 10;

export type HealthScope = { agencyId: string | null; role: "ADMIN" | "MANAGER" | "MEMBER" };

export type NeedsAttentionGroup = {
  agencyId: string | null;
  agencyName: string;
  kind: string;
  items: Array<{ id: string; subjectKey: string; message: string; clientName: string | null; since: Date; fixHref: string | null }>;
  more: number;
};

export type AgencyHealthRow = {
  id: string;
  name: string;
  clients: number;
  logins: number;
  analytics: number;
  automations: number;
  clientEmail: "ON" | "NOTICE" | "OFF";
  /** Why client email is off (same reason the send gate gives); null otherwise. */
  clientEmailReason: string | null;
  noticeEndsAt: Date | null;
  setUp: boolean;
};

export type Health = {
  needsAttention: NeedsAttentionGroup[];
  agencies: AgencyHealthRow[];
  /** Open problems in scope. The page says "All clear" only when this is 0. */
  openCount: number;
};

const KIND_ORDER = ["GREY_NOT_CONNECTED", "LOGIN_BROKEN", "ANALYTICS_FAILING", "ANALYTICS_STALE", "AUTOMATION_FAILED"];
const kindRank = (k: string) => {
  const i = KIND_ORDER.indexOf(k);
  return i === -1 ? KIND_ORDER.length : i;
};

/** Google services the grey account stands in for when an agency has no own login. */
export const GREY_FALLBACK_SERVICES = ["GOOGLE_GBP", "GOOGLE_GA", "GOOGLE_GSC", "GOOGLE_GMAIL", "GOOGLE_DRIVE"];
/** Pages only ADMIN and MANAGER can open: a MEMBER's Fix link to them would bounce (review M1). */
const MANAGER_ONLY_PREFIXES = ["/analytics/clients", "/automations/"];

/** The Fix link a role may follow, or null when the page wouldn't open for it. */
export function fixHrefFor(role: HealthScope["role"], href: string | null, adminOnly: boolean): string | null {
  if (!href) return null;
  if (adminOnly && role !== "ADMIN") return null;
  if (role === "MEMBER" && MANAGER_ONLY_PREFIXES.some((p) => href.startsWith(p))) return null;
  return href;
}

/** True when the agency uses the grey account for at least one Google service. */
export function reliesOnGrey(kind: string, ownServices: Set<string>): boolean {
  return GREY_FALLBACK_SERVICES.some((s) => !agencyMayConnect(kind, s) || !ownServices.has(s));
}

type OpenIssue = {
  id: string;
  kind: string;
  agencyId: string | null;
  clientAccountId: string | null;
  subjectKey: string;
  message: string;
  fixHref: string | null;
  adminOnlyFix: boolean;
  firstSeenAt: Date;
};

type PlatformImpact = "logins" | "analytics" | null;

/** Which agency column a platform-level row counts in (null: it affects no agency). */
function platformImpact(i: OpenIssue): PlatformImpact {
  if (i.kind === "GREY_NOT_CONNECTED" || i.subjectKey.startsWith("login:PlatformConnection:")) return "logins";
  if (i.subjectKey === "stale:fetch-off" || i.subjectKey === "analytics:store") return "analytics";
  return null;
}

/**
 * For each platform-level row, the agencies (of those in view) it affects:
 * - the grey Google account down → agencies that rely on it for any service;
 *   the grey Ads row (PlatformConnection GOOGLE_ADS) → agencies with no own Ads login;
 * - analytics fetch off / store unreadable → agencies with an active analytics id.
 * At most three small queries, run only while such a row is open.
 */
async function platformAffects(
  rows: OpenIssue[],
  agencies: Array<{ id: string; kind: string }>,
): Promise<Map<string, Set<string>>> {
  const out = new Map<string, Set<string>>();
  const ids = agencies.map((a) => a.id);
  if (rows.length === 0 || ids.length === 0) return out;
  const needLogins = rows.some((r) => platformImpact(r) === "logins");
  const needSources = rows.some((r) => platformImpact(r) === "analytics");
  const pcIds = rows.filter((r) => r.subjectKey.startsWith("login:PlatformConnection:")).map((r) => r.subjectKey.slice("login:PlatformConnection:".length));
  const [conns, platformConns, sourced] = await Promise.all([
    needLogins
      ? prisma.agencyConnection.findMany({
          where: { agencyId: { in: ids }, service: { in: [...GREY_FALLBACK_SERVICES, "GOOGLE_ADS"] } },
          select: { agencyId: true, service: true },
        })
      : Promise.resolve([] as Array<{ agencyId: string; service: string }>),
    pcIds.length
      ? prisma.platformConnection.findMany({ where: { id: { in: pcIds } }, select: { id: true, service: true } })
      : Promise.resolve([] as Array<{ id: string; service: string }>),
    needSources
      ? prisma.clientAccount.findMany({
          where: { status: "ACTIVE", agencyId: { in: ids }, dataSources: { some: { ids: { some: { active: true, releasedAt: null } } } } },
          distinct: ["agencyId"],
          select: { agencyId: true },
        })
      : Promise.resolve([] as Array<{ agencyId: string }>),
  ]);
  const own = new Map<string, Set<string>>();
  for (const c of conns) {
    const set = own.get(c.agencyId) ?? new Set<string>();
    set.add(c.service);
    own.set(c.agencyId, set);
  }
  const pcService = new Map(platformConns.map((c) => [c.id, c.service]));
  const withSources = new Set(sourced.map((c) => c.agencyId));
  for (const r of rows) {
    const impact = platformImpact(r);
    if (!impact) continue;
    let hit: string[];
    if (impact === "analytics") hit = ids.filter((id) => withSources.has(id));
    else if (pcService.get(r.subjectKey.slice("login:PlatformConnection:".length)) === "GOOGLE_ADS") {
      hit = ids.filter((id) => !own.get(id)?.has("GOOGLE_ADS"));
    } else hit = agencies.filter((a) => reliesOnGrey(a.kind, own.get(a.id) ?? new Set())).map((a) => a.id);
    out.set(r.id, new Set(hit));
  }
  return out;
}

export async function readHealth(scope: HealthScope): Promise<Health> {
  const now = new Date();
  const [agencies, clientCounts, allIssues] = await Promise.all([
    prisma.agency.findMany({
      where: scope.agencyId ? { id: scope.agencyId } : {},
      select: { id: true, name: true, kind: true, replyToEmail: true, clientEmailStartsAt: true },
      orderBy: { name: "asc" },
    }),
    prisma.clientAccount.groupBy({
      by: ["agencyId"],
      where: { status: "ACTIVE", ...(scope.agencyId ? { agencyId: scope.agencyId } : {}) },
      _count: { _all: true },
    }),
    prisma.platformIssue.findMany({
      where: { resolvedAt: null, ...(scope.agencyId ? { OR: [{ agencyId: scope.agencyId }, { agencyId: null }] } : {}) },
      select: {
        id: true,
        kind: true,
        agencyId: true,
        clientAccountId: true,
        subjectKey: true,
        message: true,
        fixHref: true,
        adminOnlyFix: true,
        firstSeenAt: true,
      },
      orderBy: [{ firstSeenAt: "asc" }, { id: "asc" }],
    }) as Promise<OpenIssue[]>,
  ]);

  const problems = allIssues.filter((i) => !SETUP_KINDS.includes(i.kind));
  const affects = await platformAffects(
    problems.filter((i) => !i.agencyId),
    agencies,
  );
  // Under a scope, a platform-level row stays only when it affects that agency.
  const issues = scope.agencyId
    ? problems.filter((i) => i.agencyId === scope.agencyId || (!i.agencyId && affects.get(i.id)?.has(scope.agencyId!)))
    : problems;

  const nameById = new Map(agencies.map((a) => [a.id, a.name]));
  const groups = new Map<string, { agencyId: string | null; kind: string; rows: OpenIssue[] }>();
  const counts = new Map<string, { logins: number; analytics: number; automations: number }>();
  const bump = (agencyId: string, column: "logins" | "analytics" | "automations") => {
    const c = counts.get(agencyId) ?? { logins: 0, analytics: 0, automations: 0 };
    c[column]++;
    counts.set(agencyId, c);
  };
  for (const i of issues) {
    const key = `${i.agencyId ?? "-"}|${i.kind}`;
    const g = groups.get(key) ?? { agencyId: i.agencyId, kind: i.kind, rows: [] };
    g.rows.push(i);
    groups.set(key, g);
    if (i.agencyId) {
      if (i.kind === "LOGIN_BROKEN" || i.kind === "GREY_NOT_CONNECTED") bump(i.agencyId, "logins");
      else if (i.kind === "ANALYTICS_FAILING" || i.kind === "ANALYTICS_STALE") bump(i.agencyId, "analytics");
      else if (i.kind === "AUTOMATION_FAILED") bump(i.agencyId, "automations");
    } else {
      const impact = platformImpact(i);
      if (impact) for (const a of affects.get(i.id) ?? []) bump(a, impact);
    }
  }

  const shown = [...groups.values()].map((g) => ({ ...g, shown: g.rows.slice(0, GROUP_CAP) }));
  const clientIds = [...new Set(shown.flatMap((g) => g.shown.map((r) => r.clientAccountId).filter((x): x is string => !!x)))];
  const [clients, senders] = await Promise.all([
    clientIds.length
      ? prisma.clientAccount.findMany({ where: { id: { in: clientIds } }, select: { id: true, businessName: true } })
      : Promise.resolve([] as Array<{ id: string; businessName: string }>),
    senderStatesForAgencies(agencies.map((a) => a.id)),
  ]);
  const clientName = new Map(clients.map((c) => [c.id, c.businessName]));

  const needsAttention: NeedsAttentionGroup[] = shown
    .map((g) => ({
      agencyId: g.agencyId,
      // Rows with no agency are the platform's own, except a team automation run with no client.
      agencyName: g.agencyId ? (nameById.get(g.agencyId) ?? "Unknown agency") : g.kind === "AUTOMATION_FAILED" ? "No client" : "Platform",
      kind: g.kind,
      items: g.shown.map((r) => ({
        id: r.id,
        subjectKey: r.subjectKey,
        message: r.message,
        clientName: r.clientAccountId ? (clientName.get(r.clientAccountId) ?? null) : null,
        since: r.firstSeenAt,
        fixHref: fixHrefFor(scope.role, r.fixHref, r.adminOnlyFix),
      })),
      more: Math.max(0, g.rows.length - GROUP_CAP),
    }))
    .sort(
      (a, b) =>
        Number(a.agencyId !== null) - Number(b.agencyId !== null) ||
        a.agencyName.localeCompare(b.agencyName) ||
        kindRank(a.kind) - kindRank(b.kind),
    );

  const clientsBy = new Map(clientCounts.map((c) => [c.agencyId, c._count._all]));
  const agencyRows: AgencyHealthRow[] = agencies.map((a) => {
    const c = counts.get(a.id);
    const n = clientsBy.get(a.id) ?? 0;
    const state = senders.get(a.id);
    // The same rule the send gate applies (clientEmailGate), from rows already read.
    const email = clientEmailStatus({
      senderReason: !state ? "No sender" : state.kind === "NONE" ? (state.reason ?? "No sender") : null,
      replyToEmail: a.replyToEmail,
      startsAt: a.clientEmailStartsAt,
      now,
    });
    return {
      id: a.id,
      name: a.name,
      clients: n,
      logins: c?.logins ?? 0,
      analytics: c?.analytics ?? 0,
      automations: c?.automations ?? 0,
      clientEmail: email.state,
      clientEmailReason: email.state === "OFF" ? email.reason : null,
      noticeEndsAt: email.state === "NOTICE" ? email.startsAt : null,
      setUp: n > 0,
    };
  });

  return { needsAttention, agencies: agencyRows, openCount: issues.length };
}
