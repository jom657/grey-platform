"use server";

// The client's access page (/access/<token>): public, no login, never `auth()`. Every action
// takes the token, is rate limited per visitor (IP + token hash) and per link, then resolves the
// token to its one client; nothing here takes a client id. Only the token's client is ever
// passed on. Answers carry public items only (src/lib/client-access/public.ts): no row detail,
// no agency-only reason. The token is never logged.
import { headers } from "next/headers";
import prisma from "@/lib/prisma";
import { parseAccentColor } from "@/lib/agencies/accent";
import { brandForAgency } from "@/lib/platform/brand";
import { consumeAccessRateLimit } from "@/lib/intake/rate-limit";
import { hashAccessToken, resolveAccessLink } from "@/lib/client-access/links";
import { loadAccessItems, setItemSkipped, type AccessItemView } from "@/lib/client-access/items";
import { checkAccess, submitAdsCustomerId, submitWordPress } from "@/lib/client-access/verify";
import { toPublicItems, type PublicAccessItem, type PublicAccessPage } from "@/lib/client-access/public";
import { ACCESS_ITEMS, type AccessItemKey } from "@/lib/client-access/types";

type Failure = { ok: false; error: string; items?: PublicAccessItem[] };
export type AccessActionResult = { ok: true; items: PublicAccessItem[] } | Failure;

const NOT_ACTIVE = "This link is no longer active.";
const TOO_MANY = "Too many tries. Wait a few minutes and try again.";
const FAILED = "Something went wrong. Try again in a minute.";
const MAX_TOKEN = 200;
const MAX_FIELD = 500;
/** The page's background check answers within this (kept short: server actions run one at a time, so the client's own clicks wait behind it); rows still running finish and show next time. */
const CHECK_BUDGET_MS = 8_000;

type Link = { clientAccountId: string; agencyId: string };

/** The IP our proxy saw: the right-most X-Forwarded-For entry (left ones are client-supplied). */
async function clientIp(): Promise<string> {
  const h = await headers();
  const hops = (h.get("x-forwarded-for") ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  return hops[hops.length - 1] ?? "";
}

/** Rate limit, then resolve. A failure is the neutral answer; a link is only the token's client. */
async function open(token: unknown): Promise<Link | Failure> {
  if (typeof token !== "string" || !token || token.length > MAX_TOKEN) return { ok: false, error: NOT_ACTIVE };
  const linkKey = hashAccessToken(token).slice(0, 32);
  if (!(await consumeAccessRateLimit(linkKey, await clientIp())).ok) return { ok: false, error: TOO_MANY };
  const link = await resolveAccessLink(token);
  if (!link) return { ok: false, error: NOT_ACTIVE };
  return { clientAccountId: link.clientAccountId, agencyId: link.agencyId };
}

const isFailure = (x: Link | Failure): x is Failure => "ok" in x;
const isItem = (v: unknown): v is AccessItemKey => typeof v === "string" && (ACCESS_ITEMS as string[]).includes(v);
const str = (v: unknown) => (typeof v === "string" ? v.slice(0, MAX_FIELD) : "");

async function items(link: Link): Promise<PublicAccessItem[]> {
  return toPublicItems(await loadAccessItems(link.agencyId, link.clientAccountId));
}

/** Runs `fn` on the resolved link; an unexpected error answers neutrally (logged without the token). */
async function withLink<T>(token: unknown, fn: (link: Link) => Promise<T | Failure>): Promise<T | Failure> {
  const link = await open(token);
  if (isFailure(link)) return link;
  try {
    return await fn(link);
  } catch (err) {
    console.error("[client-access] action failed", err instanceof Error ? err.message : "error");
    return { ok: false, error: FAILED };
  }
}

/**
 * The page: brand, business name and the stored rows. No Google call here, so the first render
 * never waits on Google; the page starts `refreshAccessItems` after it loads.
 */
export async function getAccessPage(token: string): Promise<PublicAccessPage | Failure> {
  return withLink(token, async (link) => {
    const client = await prisma.clientAccount.findUnique({
      where: { id: link.clientAccountId },
      select: { businessName: true, agency: { select: { brandName: true, logoUrl: true, accentColor: true } } },
    });
    if (!client?.agency) return { ok: false, error: NOT_ACTIVE };
    let accent: string | null = null;
    try {
      accent = parseAccentColor(client.agency.accentColor);
    } catch {
      accent = null;
    }
    const brand = brandForAgency(client.agency);
    return {
      ok: true as const,
      agency: { name: brand.name, logoUrl: brand.logoUrl, accent },
      businessName: client.businessName,
      items: await items(link),
    };
  });
}

/** checkAccess within CHECK_BUDGET_MS; null when it failed or ran over (the check keeps going). */
async function checkWithinBudget(clientAccountId: string): Promise<AccessItemView[] | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const check = checkAccess(clientAccountId).catch((err: unknown) => {
    console.error("[client-access] page check failed", err instanceof Error ? err.message : "error");
    return null;
  });
  const budget = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), CHECK_BUDGET_MS);
  });
  try {
    return await Promise.race([check, budget]);
  } finally {
    clearTimeout(timer);
  }
}

/** The page's check after it loads: the throttled check of the open rows (60 s gap), then the rows. */
export async function refreshAccessItems(token: string): Promise<AccessActionResult> {
  return withLink(token, async (link) => {
    const views = await checkWithinBudget(link.clientAccountId);
    return { ok: true as const, items: views ? toPublicItems(views) : await items(link) };
  });
}

/** "I've done this, check now" (the 10 s floor inside checkAccess still applies). */
export async function checkAccessNow(token: string, item: AccessItemKey): Promise<AccessActionResult> {
  return withLink(token, async (link) => {
    if (!isItem(item)) return { ok: false, error: "Not available" };
    const views = await checkAccess(link.clientAccountId, { items: [item], force: true });
    return { ok: true as const, items: toPublicItems(views) };
  });
}

/** "I don't use this" (skipped: true) and "Undo" (false). Only offered rows the agency hasn't turned off. */
export async function skipAccessItem(token: string, item: AccessItemKey, skipped: boolean): Promise<AccessActionResult> {
  return withLink(token, async (link) => {
    if (!isItem(item)) return { ok: false, error: "Not available" };
    const row = (await loadAccessItems(link.agencyId, link.clientAccountId)).find((v) => v.item === item);
    if (!row || row.state === "OFF") return { ok: false, error: "Not available" };
    await setItemSkipped(link.agencyId, link.clientAccountId, item, skipped === true, "client");
    return { ok: true as const, items: await items(link) };
  });
}

/** The client's Google Ads customer id (manager mode sends the link request; email mode checks). */
export async function submitAdsId(token: string, raw: string): Promise<AccessActionResult> {
  return withLink(token, async (link) => {
    const res = await submitAdsCustomerId(link.clientAccountId, str(raw));
    if (!res.ok) return { ok: false, error: res.error, items: await items(link) };
    return { ok: true as const, items: await items(link) };
  });
}

/** Site URL, username and app password, checked with WordPress. The password is never returned. */
export async function submitWordPressAccess(
  token: string,
  input: { siteUrl: string; username: string; appPassword: string },
): Promise<AccessActionResult> {
  return withLink(token, async (link) => {
    const res = await submitWordPress(link.clientAccountId, {
      siteUrl: str(input?.siteUrl),
      username: str(input?.username),
      appPassword: str(input?.appPassword),
    });
    if (!res.ok) return { ok: false, error: res.error, items: await items(link) };
    return { ok: true as const, items: await items(link) };
  });
}
