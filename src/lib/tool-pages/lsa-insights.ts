// What the Local Services Ads Clients tab shows beyond the shared columns: the last 30 days of leads,
// what is still missing per client, the replies a new lead gets, and its newest leads. LSA models are
// platform-only, so the caller passes only ids it has proved belong to the agency (see lsa.ts).
import prisma from "@/lib/prisma";
import { parseFollowups } from "@/lib/lsa/followups";
import { humanizeService } from "@/lib/lsa/format";

export const LSA_WINDOW_DAYS = 30;
/** Older conversations aren't read from Google any more, so "waiting" would be a guess. */
const WAITING_DAYS = 7;
const RECENT = 5;
const DAY = 86_400_000;
const DEFAULT_TZ = "America/New_York";

export type LsaLeadKind = "message" | "call" | "other";
/** Leads that came in on one day (`day` is YYYY-MM-DD). */
export type LsaDay = { day: string; message: number; call: number; other: number };

export type LsaRecentLead = { id: string; title: string; kind: LsaLeadKind; at: string; waiting: boolean };

/** The replies a new message lead gets, in the client's own words. */
export type LsaReplyFlow = {
  initial: string;
  afterHours: string | null;
  noPhone: string | null;
  followups: { delayMinutes: number; template: string }[];
};

export type LsaClientInsight = {
  /** What the client needs before replies can go out. `link` is null when no link request is needed. */
  setup: { login: boolean; link: boolean | null; settings: boolean };
  leads: number;
  /** Message leads of the last 7 days whose newest message is the customer's. */
  waiting: number;
  /** Median minutes from a message lead to the first reply; null when none got one. */
  replyMinutes: number | null;
  flow: LsaReplyFlow | null;
  recent: LsaRecentLead[];
};

export type LsaInsights = { days: LsaDay[]; byAccount: Record<string, LsaClientInsight> };

export type LsaReadiness = { login: boolean; link: boolean | null };

export function kindOf(leadType: string): LsaLeadKind {
  if (leadType === "MESSAGE") return "message";
  return leadType === "PHONE_CALL" ? "call" : "other";
}

/** The date in a time zone, as YYYY-MM-DD. A zone typed wrong in the settings falls back to New York. */
function dayIn(at: Date, timeZone: string): string {
  const format = (tz: string) =>
    new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(at);
  try {
    return format(timeZone);
  } catch {
    return format(DEFAULT_TZ);
  }
}

/** The last 30 dates up to today, oldest first. */
function windowDays(now: Date): string[] {
  const today = Date.parse(`${dayIn(now, DEFAULT_TZ)}T00:00:00Z`);
  return Array.from({ length: LSA_WINDOW_DAYS }, (_, i) =>
    new Date(today - (LSA_WINDOW_DAYS - 1 - i) * DAY).toISOString().slice(0, 10),
  );
}

export function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

/** `ids` must already be the agency's own (ACTIVE clients). */
export async function loadLsaInsights(
  ids: string[],
  readiness: ReadonlyMap<string, LsaReadiness>,
  now: Date = new Date(),
): Promise<LsaInsights> {
  const dates = windowDays(now);
  const days = new Map<string, LsaDay>(dates.map((day) => [day, { day, message: 0, call: 0, other: 0 }]));
  if (ids.length === 0) return { days: [...days.values()], byAccount: {} };

  const [configs, leads] = await Promise.all([
    prisma.lsaAutomationConfig.findMany({
      where: { lsaCustomerId: { in: ids } },
      select: { lsaCustomerId: true, initialTemplate: true, afterHoursTemplate: true, noPhoneTemplate: true, followups: true, timezone: true },
    }),
    prisma.lsaLead.findMany({
      where: { lsaCustomerId: { in: ids }, leadCreatedAt: { gte: new Date(now.getTime() - LSA_WINDOW_DAYS * DAY) } },
      orderBy: { leadCreatedAt: "desc" },
      select: { id: true, lsaCustomerId: true, leadType: true, status: true, contactName: true, serviceId: true, leadCreatedAt: true, lastInboundAt: true },
    }),
  ]);
  const messageIds = leads.filter((l) => l.leadType === "MESSAGE").map((l) => l.id);
  const replies = messageIds.length
    ? await prisma.lsaMessage.groupBy({
        by: ["leadId"],
        where: { leadId: { in: messageIds }, direction: "OUTBOUND" },
        _min: { sentAt: true },
        _max: { sentAt: true },
      })
    : [];
  const replyOf = new Map(replies.map((r) => [r.leadId, { first: r._min.sentAt, last: r._max.sentAt }]));
  const cfgOf = new Map(configs.map((c) => [c.lsaCustomerId, c]));
  const waitingSince = now.getTime() - WAITING_DAYS * DAY;

  const byAccount: Record<string, LsaClientInsight> = {};
  for (const id of ids) {
    const cfg = cfgOf.get(id);
    const ready = readiness.get(id);
    const mine = leads.filter((l) => l.lsaCustomerId === id);
    const minutes: number[] = [];
    let waiting = 0;
    const recent: LsaRecentLead[] = [];
    for (const l of mine) {
      const at = new Date(l.leadCreatedAt!);
      const kind = kindOf(l.leadType);
      // A zone ahead of or behind New York can fall one day outside the window: keep it on the edge.
      const date = dayIn(at, cfg?.timezone || DEFAULT_TZ);
      const slot = days.get(date) ?? days.get(date < dates[0] ? dates[0] : dates[dates.length - 1])!;
      slot[kind] += 1;

      const reply = replyOf.get(l.id);
      if (kind === "message" && reply?.first) minutes.push(Math.max(0, (new Date(reply.first).getTime() - at.getTime()) / 60_000));
      const isWaiting =
        kind === "message" &&
        (l.status === "NEW" || l.status === "RESPONDED") &&
        at.getTime() >= waitingSince &&
        !!l.lastInboundAt &&
        (!reply?.last || new Date(l.lastInboundAt) > new Date(reply.last));
      if (isWaiting) waiting += 1;
      if (recent.length < RECENT) {
        recent.push({
          id: l.id,
          title: l.contactName?.trim() || humanizeService(l.serviceId) || "Lead without a name",
          kind,
          at: at.toISOString(),
          waiting: isWaiting,
        });
      }
    }
    byAccount[id] = {
      setup: { login: ready?.login ?? false, link: ready?.link ?? null, settings: !!cfg },
      leads: mine.length,
      waiting,
      replyMinutes: median(minutes),
      flow: cfg
        ? {
            initial: cfg.initialTemplate,
            afterHours: cfg.afterHoursTemplate?.trim() || null,
            noPhone: cfg.noPhoneTemplate?.trim() || null,
            followups: parseFollowups(cfg.followups),
          }
        : null,
      recent,
    };
  }
  return { days: [...days.values()], byAccount };
}
