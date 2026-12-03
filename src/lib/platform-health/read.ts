// Platform health page reader (operator console Task 4). Reads only the
// PlatformIssue table plus a few counts, so it stays fast at 100 agencies:
// one query each for agencies, client counts, open issues, the names of the
// clients shown, and the sender states. Lists are grouped per agency and kind
// and capped at GROUP_CAP rows with a "more" count.
import prisma from "@/lib/prisma";
import { senderStatesForAgencies } from "@/lib/platform/sender";

export const GROUP_CAP = 10;

export type HealthScope = { agencyId: string | null; role: "ADMIN" | "MANAGER" | "MEMBER" };

export type NeedsAttentionGroup = {
  agencyId: string | null;
  agencyName: string;
  kind: string;
  items: Array<{ id: string; message: string; clientName: string | null; since: Date; fixHref: string | null }>;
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
  noticeEndsAt: Date | null;
  setUp: boolean;
};

export type Health = {
  needsAttention: NeedsAttentionGroup[];
  agencies: AgencyHealthRow[];
  /** Open problems in scope. The page says "All clear" only when this is 0. */
  openCount: number;
};

const KIND_ORDER = ["GREY_NOT_CONNECTED", "LOGIN_BROKEN", "ANALYTICS_FAILING", "ANALYTICS_STALE", "AUTOMATION_FAILED", "CLIENT_EMAIL_OFF"];
const kindRank = (k: string) => {
  const i = KIND_ORDER.indexOf(k);
  return i === -1 ? KIND_ORDER.length : i;
};
const PLATFORM_KINDS = ["GREY_NOT_CONNECTED", "ANALYTICS_STALE"];

export async function readHealth(scope: HealthScope): Promise<Health> {
  const now = new Date();
  const [agencies, clientCounts, issues] = await Promise.all([
    prisma.agency.findMany({
      where: scope.agencyId ? { id: scope.agencyId } : {},
      select: { id: true, name: true, clientEmailStartsAt: true },
      orderBy: { name: "asc" },
    }),
    prisma.clientAccount.groupBy({
      by: ["agencyId"],
      where: { status: "ACTIVE", ...(scope.agencyId ? { agencyId: scope.agencyId } : {}) },
      _count: { _all: true },
    }),
    prisma.platformIssue.findMany({
      where: { resolvedAt: null, ...(scope.agencyId ? { agencyId: scope.agencyId } : {}) },
      select: { id: true, kind: true, agencyId: true, clientAccountId: true, message: true, fixHref: true, adminOnlyFix: true, firstSeenAt: true },
      orderBy: [{ firstSeenAt: "asc" }, { id: "asc" }],
    }),
  ]);

  const nameById = new Map(agencies.map((a) => [a.id, a.name]));
  const groups = new Map<string, { agencyId: string | null; kind: string; rows: typeof issues }>();
  const counts = new Map<string, { logins: number; analytics: number; automations: number }>();
  for (const i of issues) {
    const key = `${i.agencyId ?? "-"}|${i.kind}`;
    const g = groups.get(key) ?? { agencyId: i.agencyId, kind: i.kind, rows: [] };
    g.rows.push(i);
    groups.set(key, g);
    if (i.agencyId) {
      const c = counts.get(i.agencyId) ?? { logins: 0, analytics: 0, automations: 0 };
      if (i.kind === "LOGIN_BROKEN" || i.kind === "GREY_NOT_CONNECTED") c.logins++;
      else if (i.kind === "ANALYTICS_FAILING" || i.kind === "ANALYTICS_STALE") c.analytics++;
      else if (i.kind === "AUTOMATION_FAILED") c.automations++;
      counts.set(i.agencyId, c);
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
      agencyName: g.agencyId ? (nameById.get(g.agencyId) ?? "Unknown agency") : PLATFORM_KINDS.includes(g.kind) ? "Platform" : "Unattributed",
      kind: g.kind,
      items: g.shown.map((r) => ({
        id: r.id,
        message: r.message,
        clientName: r.clientAccountId ? (clientName.get(r.clientAccountId) ?? null) : null,
        since: r.firstSeenAt,
        fixHref: r.adminOnlyFix && scope.role !== "ADMIN" ? null : r.fixHref,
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
    const startsAt = a.clientEmailStartsAt;
    const state = senders.get(a.id);
    const noticeEndsAt = startsAt && startsAt.getTime() > now.getTime() ? startsAt : null;
    const clientEmail: AgencyHealthRow["clientEmail"] = !state || state.kind === "NONE" ? "OFF" : noticeEndsAt ? "NOTICE" : "ON";
    return {
      id: a.id,
      name: a.name,
      clients: n,
      logins: c?.logins ?? 0,
      analytics: c?.analytics ?? 0,
      automations: c?.automations ?? 0,
      clientEmail,
      noticeEndsAt: clientEmail === "NOTICE" ? noticeEndsAt : null,
      setUp: n > 0,
    };
  });

  return { needsAttention, agencies: agencyRows, openCount: issues.length };
}
