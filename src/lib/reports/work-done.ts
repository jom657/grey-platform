// The "What we did" feed on a client's report: published work read from the work tables, plus the
// items the agency added by hand, merged newest first. Always through tenantDb(agencyId).
import { tenantDb } from "@/lib/tenant/db";
import { isModuleEnabled } from "@/lib/platform/modules";
import { CHANNEL_LABELS } from "@/lib/blog/constants";
import { validateMonth } from "./notes";
import { agencyHasTasks } from "@/lib/agency-tasks/feature";
import { listHidden, listWorkItems } from "./work-items";
import type { WorkKind } from "@prisma/client";

export type WorkDoneItem = {
  day: string; // YYYY-MM-DD (UTC)
  kind: WorkKind | "MANUAL";
  text: string;
  url: string | null;
  shares?: WorkShare[]; // BLOG_POST only
  ref: { kind: WorkKind; refId: string } | null; // null for MANUAL and grouped review days
  refs?: string[]; // REVIEW_REPLY group: the reply record ids
  hidden?: boolean; // only with includeHidden
};

/** One social share of a blog post; `channel` is the display name ("Facebook"), hideable on its own. */
export type WorkShare = { channel: string; url: string | null; refId: string; hidden?: boolean };

export const WORK_DONE_LIMIT = 50;

type Entry = { ts: number; item: WorkDoneItem };

const day = (d: Date) => d.toISOString().slice(0, 10);

function firstLine(body: string): string {
  const line = body.trim().split(/\r?\n/)[0].trim();
  return line.length > 80 ? `${line.slice(0, 80).trimEnd()}…` : line;
}

function pathOf(pageUrl: string): string {
  try {
    return new URL(pageUrl).pathname || "/";
  } catch {
    return pageUrl;
  }
}

const SEO_TEXT = {
  TITLE_META: (p: string) => `Improved the title and description of ${p}`,
  SCHEMA: (p: string) => `Added search-result details to ${p}`,
  REFRESH: (p: string) => `Refreshed the content of ${p}`,
  CHECK_INDEXING: (p: string) => `Asked Google to index ${p}`,
} as const;

type WorkDoneOpts = { now?: Date; includeHidden?: boolean; groupReviews?: boolean; limit?: number; excludeManual?: boolean };

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const nextDay = (d: string) => new Date(Date.parse(`${d}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);

export async function readWorkDone(
  agencyId: string,
  clientAccountId: string,
  month: string,
  opts: WorkDoneOpts = {},
): Promise<{ items: WorkDoneItem[]; more: number }> {
  validateMonth(month);
  const [y, m] = month.split("-").map(Number);
  const last = new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
  return readWorkDoneRange(agencyId, clientAccountId, `${month}-01`, last, opts);
}

/** The same feed for the days from..to (YYYY-MM-DD, inclusive); nothing dated after today. */
export async function readWorkDoneRange(
  agencyId: string,
  clientAccountId: string,
  from: string,
  to: string,
  opts: WorkDoneOpts = {},
): Promise<{ items: WorkDoneItem[]; more: number }> {
  if (!DAY_RE.test(from) || !DAY_RE.test(to) || from > to) throw new Error("Dates must look like 2026-11-01, start first");
  const now = opts.now ?? new Date();
  const groupReviews = opts.groupReviews ?? true;
  const start = new Date(`${from}T00:00:00.000Z`);
  const end = new Date(Math.min(Date.parse(`${nextDay(to)}T00:00:00.000Z`), now.getTime() + 1));
  const inMonth = { gte: start, lt: end };
  const db = tenantDb(agencyId);
  const photos = isModuleEnabled("photos");

  const tasksOn = await agencyHasTasks(agencyId);
  const [blogs, gbpPosts, replies, fixes, photoRows, manual, hidden, taskRows] = await Promise.all([
    db.blogPost.findMany({
      where: { clientAccountId, status: { in: ["PUBLISHED", "PARTIAL"] }, publishedAt: inMonth },
      select: { id: true, title: true, wpUrl: true, driveDocId: true, publishedAt: true },
    }),
    db.gbpPost.findMany({
      where: { clientAccountId, status: "PUBLISHED", publishedAt: inMonth },
      select: { id: true, body: true, publishedAt: true },
    }),
    db.gbpReviewRecord.findMany({
      where: { clientAccountId, replyState: "POSTED", postedAt: inMonth },
      select: { id: true, postedAt: true },
    }),
    db.seoFix.findMany({
      where: { clientAccountId, status: "DONE", doneAt: inMonth },
      select: { id: true, type: true, pageUrl: true, doneAt: true },
    }),
    photos
      ? db.photoCandidate.findMany({
          where: { clientAccountId, status: { in: ["PUBLISHED", "PARTIAL"] }, publishedAt: inMonth },
          select: { id: true, caption: true, wpUrl: true, publishedAt: true },
        })
      : Promise.resolve([]),
    opts.excludeManual ? Promise.resolve([]) : listManual(agencyId, clientAccountId, from, to),
    listHidden(agencyId, clientAccountId),
    tasksOn
      ? db.task.findMany({
          where: { completedAt: inMonth, subproject: { isAgencyBoard: true }, project: { clientAccountId } },
          select: { id: true, title: true, completedAt: true },
        })
      : Promise.resolve([]),
  ]);

  const socials = blogs.length
    ? await db.socialPost.findMany({
        where: {
          blogPostId: { in: blogs.map((b) => b.id) },
          OR: [
            { status: "PUBLISHED", publishedAt: { not: null } },
            { status: "MANUAL", markedPostedAt: { not: null } },
          ],
        },
        select: { id: true, blogPostId: true, channel: true, url: true },
      })
    : [];

  const isHidden = (kind: WorkKind, id: string) => hidden.has(`${kind}:${id}`);
  const keep = (kind: WorkKind, id: string) => opts.includeHidden || !isHidden(kind, id);
  const flag = (kind: WorkKind, id: string) => (opts.includeHidden && isHidden(kind, id) ? { hidden: true } : {});
  const entries: Entry[] = [];

  for (const b of blogs) {
    if (!keep("BLOG_POST", b.id)) continue;
    const shares = socials
      .filter((s) => s.blogPostId === b.id && keep("SOCIAL_POST", s.id))
      .map((s): WorkShare => ({ channel: CHANNEL_LABELS[s.channel] ?? String(s.channel), url: s.url, refId: s.id, ...flag("SOCIAL_POST", s.id) }));
    const ts = b.publishedAt!;
    entries.push({
      ts: ts.getTime(),
      item: {
        day: day(ts),
        kind: "BLOG_POST",
        text: `Blog post: ${b.title}`,
        url: b.wpUrl ?? (b.driveDocId ? `https://docs.google.com/document/d/${b.driveDocId}` : null),
        ...(shares.length ? { shares } : {}),
        ref: { kind: "BLOG_POST", refId: b.id },
        ...flag("BLOG_POST", b.id),
      },
    });
  }

  for (const g of gbpPosts) {
    if (!keep("GBP_POST", g.id)) continue;
    const ts = g.publishedAt!;
    entries.push({
      ts: ts.getTime(),
      item: { day: day(ts), kind: "GBP_POST", text: `Google post: ${firstLine(g.body)}`, url: null, ref: { kind: "GBP_POST", refId: g.id }, ...flag("GBP_POST", g.id) },
    });
  }

  const replyItem = (id: string, ts: Date): Entry => ({
    ts: ts.getTime(),
    item: { day: day(ts), kind: "REVIEW_REPLY", text: "Replied to 1 review", url: null, ref: { kind: "REVIEW_REPLY", refId: id }, ...flag("REVIEW_REPLY", id) },
  });
  const kept = replies.filter((r) => keep("REVIEW_REPLY", r.id));
  if (!groupReviews) {
    for (const r of kept) entries.push(replyItem(r.id, r.postedAt!));
  } else {
    const byDay = new Map<string, { ts: number; ids: string[] }>();
    for (const r of kept) {
      if (isHidden("REVIEW_REPLY", r.id)) {
        entries.push(replyItem(r.id, r.postedAt!)); // hidden (includeHidden only): shown singly, flagged
        continue;
      }
      const d = day(r.postedAt!);
      const g = byDay.get(d) ?? { ts: 0, ids: [] };
      g.ts = Math.max(g.ts, r.postedAt!.getTime());
      g.ids.push(r.id);
      byDay.set(d, g);
    }
    for (const [d, g] of byDay) {
      entries.push({
        ts: g.ts,
        item: {
          day: d,
          kind: "REVIEW_REPLY",
          text: g.ids.length === 1 ? "Replied to 1 review" : `Replied to ${g.ids.length} reviews`,
          url: null,
          ref: null,
          refs: g.ids,
        },
      });
    }
  }

  for (const f of fixes) {
    if (!keep("SEO_FIX", f.id)) continue;
    const ts = f.doneAt!;
    entries.push({
      ts: ts.getTime(),
      item: { day: day(ts), kind: "SEO_FIX", text: SEO_TEXT[f.type](pathOf(f.pageUrl)), url: f.pageUrl, ref: { kind: "SEO_FIX", refId: f.id }, ...flag("SEO_FIX", f.id) },
    });
  }

  for (const p of photoRows) {
    if (!keep("PHOTO", p.id)) continue;
    const ts = p.publishedAt!;
    entries.push({
      ts: ts.getTime(),
      item: { day: day(ts), kind: "PHOTO", text: p.caption?.trim() ? `Added a photo: ${p.caption.trim()}` : "Added a photo", url: p.wpUrl, ref: { kind: "PHOTO", refId: p.id }, ...flag("PHOTO", p.id) },
    });
  }

  for (const k of taskRows) {
    if (!keep("TASK", k.id)) continue;
    const ts = k.completedAt!;
    entries.push({
      ts: ts.getTime(),
      item: { day: day(ts), kind: "TASK", text: k.title, url: null, ref: { kind: "TASK", refId: k.id }, ...flag("TASK", k.id) },
    });
  }

  for (const w of opts.excludeManual ? [] : manual) {
    const ts = new Date(`${w.doneOn}T00:00:00.000Z`).getTime();
    if (ts > now.getTime()) continue; // nothing dated after today
    entries.push({ ts, item: { day: w.doneOn, kind: "MANUAL", text: w.title, url: w.url, ref: null } });
  }

  entries.sort((a, b) => b.ts - a.ts);
  const limit = opts.limit ?? WORK_DONE_LIMIT;
  return { items: entries.slice(0, limit).map((e) => e.item), more: Math.max(0, entries.length - limit) };
}

/** Hand-added items dated from..to: one month read per month the range touches. */
async function listManual(agencyId: string, clientAccountId: string, from: string, to: string) {
  const months: string[] = [];
  for (let m = from.slice(0, 7); m <= to.slice(0, 7); ) {
    months.push(m);
    const [y, mo] = m.split("-").map(Number);
    m = new Date(Date.UTC(y, mo, 1)).toISOString().slice(0, 7);
  }
  const lists = await Promise.all(months.map((m) => listWorkItems(agencyId, clientAccountId, m)));
  return lists.flat().filter((w) => w.doneOn >= from && w.doneOn <= to);
}
