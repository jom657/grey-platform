// Verification (spec "Verification"): each access row is checked against what the agency's
// own grant-to login really sees, and turns DONE by itself. Reads only, except the GBP
// invitation accept and the Ads link request (both behind the OUTBOUND_MODE guard).
// Details are for the agency; the client page never shows them.
import prisma from "@/lib/prisma";
import { domainsOverlap, matchableDomain, normalizeName } from "@/lib/agency-workspace/match";
import { acceptGbpInvitation, listGbpInvitations } from "@/lib/gbp/invitations";
import { AdsLinkError, agencyManagerLogin, assertAdsIdFree, readAdsLinkStatusFrom, sendAdsLinkRequestFrom, type AdsLinkStatus } from "@/lib/platform/ads-link";
import { accessTokenOf, resolveLogin, resolvedLoginFrom, type GoogleService, type ResolvedLogin } from "@/lib/platform/client-login";
import { DataSourceIdTakenError, addClientDataSourceId, anyOwnerOfExternalId, clientExternalIds, retireReplacedAdsId } from "@/lib/platform/data-source-ids";
import { createLimiter } from "@/lib/platform/limit";
import { OutboundBlockedError, assertOutboundAllowed, outboundAllowed } from "@/lib/platform/outbound";
import { adsCustomers, gaProperties, gbpLocations, gscSites } from "@/lib/platform/visible-properties";
import { loadAccessItems, setItemSkipped, type AccessItemView } from "./items";
import type { AccessItemKey, AccessState, AccessTarget } from "./types";

export { normalizeWpUrl } from "@/lib/wordpress/site-guard";
export { saveWordPressCreds, submitWordPress } from "./wordpress";

const GAP_MS = 60_000;
const FORCE_GAP_MS = 10_000;
const CLOSED: AccessState[] = ["DONE", "SKIPPED", "OFF"];
const NOUN: Record<Exclude<AccessItemKey, "WORDPRESS">, string> = {
  GBP: "Business Profile",
  GSC: "Search Console",
  GA: "Google Analytics",
  ADS: "Google Ads",
};
// accessTargets' reasons for a login that exists but is BROKEN (spec Review Focus 5: PROBLEM, not WAITING).
const RECONNECT_REASONS = new Set(["Reconnect your Google reporting login", "Reconnect your Google Ads manager"]);

type RowResult = { state: AccessState; detail: string | null };
type Client = { id: string; agencyId: string; businessName: string; website: string | null };
type Ctx = { client: Client; adsCustomerId: string | null; detail: string | null };

const result = (state: AccessState, detail: string | null = null): RowResult => ({ state, detail });

/** A login error → "<Service> login needs reconnecting"; anything else → Google's short message. */
function problemFor(item: Exclude<AccessItemKey, "WORDPRESS">, err: unknown, manager = false): RowResult {
  const name = err instanceof Error ? err.name : "";
  if (name === "ClientLoginError" || name === "AgencyConnectionError") {
    return result("PROBLEM", manager ? "Google Ads manager needs reconnecting" : `${NOUN[item]} login needs reconnecting`);
  }
  const message = err instanceof Error && err.message ? err.message : `${NOUN[item]} check failed`;
  return result("PROBLEM", message.length > 300 ? `${message.slice(0, 299)}…` : message);
}

/** The agency reporting login a row is granted to, alone (no fallback to another login). */
async function reportingLogin(client: Client, service: GoogleService, agencyLoginId: string): Promise<ResolvedLogin> {
  const walked = await resolveLogin({ agencyId: client.agencyId, service, agencyLoginId });
  return resolvedLoginFrom(walked, service);
}

/** True when `raw` names a domain overlapping the client's website (never for a missing or shared host). */
function onClientDomain(client: Client, raw: string | null | undefined): boolean {
  const mine = matchableDomain(client.website);
  const theirs = matchableDomain(raw);
  return !!mine && !!theirs && domainsOverlap(mine, theirs);
}

const OWNED_ELSEWHERE = "Matches a property already on another client";

/**
 * The common "match" rule (spec steps 2–3): an active id already visible → DONE; else exactly
 * one free match is linked (pinned to this login when the client has no other id for the
 * service; ids on another login stay put → NEEDS_PICK); several → NEEDS_PICK; none → WAITING.
 */
async function linkMatch(client: Client, service: GoogleService, loginId: string, visibleIds: string[], matched: string[]): Promise<RowResult> {
  const existing = await clientExternalIds(client.id, service);
  if (existing.some((id) => visibleIds.includes(id))) return result("DONE");

  const free: string[] = [];
  let ownedElsewhere = 0;
  for (const id of new Set(matched)) {
    const owner = await anyOwnerOfExternalId(service, id);
    if (!owner || owner === client.id) free.push(id);
    else ownedElsewhere++;
  }
  // Agency-only detail (toPublicItems never sends `detail` to the client's page).
  if (free.length === 0) return result("WAITING", ownedElsewhere ? OWNED_ELSEWHERE : null);
  if (free.length > 1) return result("NEEDS_PICK", "More than one property matches: pick one on Data sources");

  if (existing.length > 0) {
    const source = await prisma.clientDataSource.findUnique({
      where: { clientAccountId_service: { clientAccountId: client.id, service } },
      select: { agencyLoginId: true },
    });
    if (source?.agencyLoginId !== loginId) return result("NEEDS_PICK", "Already linked through another login");
  }
  try {
    await prisma.$transaction(async (tx) => {
      await addClientDataSourceId(tx, client.id, service, free[0]);
      if (existing.length === 0) {
        await tx.clientDataSource.updateMany({ where: { clientAccountId: client.id, service }, data: { agencyLoginId: loginId } });
      }
    });
  } catch (err) {
    if (err instanceof DataSourceIdTakenError) return result("WAITING");
    throw err;
  }
  return result("DONE");
}

type EmailTarget = Extract<AccessTarget, { agencyLoginId: string }>;

async function checkGbp({ client }: Ctx, target: EmailTarget): Promise<RowResult> {
  const login = await reportingLogin(client, "GOOGLE_GBP", target.agencyLoginId);
  const token = accessTokenOf(login);
  const name = normalizeName(client.businessName);

  // Invites must be accepted by the invitee: only a name from this list is ever accepted. A failed
  // invitations call counts as no invites, so a location the login already sees still links.
  let listed: Awaited<ReturnType<typeof listGbpInvitations>> = [];
  try {
    listed = await listGbpInvitations(token);
  } catch (err) {
    console.error("[client-access] GBP invitations check failed", err instanceof Error ? err.message : "error");
  }
  const invites = listed.filter(
    (i) => (!!name && !!i.targetTitle && normalizeName(i.targetTitle) === name) || onClientDomain(client, i.targetWebsite),
  );
  let pending: string | null = null;
  if (invites.length === 1) {
    if (outboundAllowed("gbp", invites[0].name)) await acceptGbpInvitation(token, invites[0].name);
    else pending = "Invite received: accept it in Business Profile";
  } else if (invites.length > 1) {
    pending = "Several invites match: accept the right one in Business Profile";
  }

  const locations = await gbpLocations(login);
  const sameName = name ? locations.filter((l) => normalizeName(l.title) === name) : [];
  const matched = [
    ...locations.filter((l) => onClientDomain(client, l.website)).map((l) => l.id),
    ...(sameName.length === 1 ? [sameName[0].id] : []),
  ];
  const r = await linkMatch(client, "GOOGLE_GBP", target.agencyLoginId, locations.map((l) => l.id), matched);
  return r.state !== "DONE" && pending ? result("INVITE_PENDING", pending) : r;
}

async function checkGsc({ client }: Ctx, target: EmailTarget): Promise<RowResult> {
  const sites = await gscSites(await reportingLogin(client, "GOOGLE_GSC", target.agencyLoginId));
  const ids = sites.map((s) => s.id);
  let matched = ids.filter((id) => onClientDomain(client, id));
  // Several matches with exactly one domain property (sc-domain:, covers every URL prefix): that one.
  const domainProps = matched.filter((id) => id.startsWith("sc-domain:"));
  if (matched.length > 1 && domainProps.length === 1) matched = domainProps;
  return linkMatch(client, "GOOGLE_GSC", target.agencyLoginId, ids, matched);
}

async function checkGa({ client }: Ctx, target: EmailTarget): Promise<RowResult> {
  const login = await reportingLogin(client, "GOOGLE_GA", target.agencyLoginId);
  const props = await gaProperties(login, true, createLimiter(4));
  const matched = props.filter((p) => onClientDomain(client, p.website)).map((p) => p.id);
  return linkMatch(client, "GOOGLE_GA", target.agencyLoginId, props.map((p) => p.id), matched);
}

/** Ads, email mode: no website on Ads accounts, so only the id the client typed is matched. */
async function checkAdsEmail({ client, adsCustomerId }: Ctx, target: EmailTarget): Promise<RowResult> {
  const ids = (await adsCustomers(await reportingLogin(client, "GOOGLE_ADS", target.agencyLoginId))).map((c) => c.id);
  const typed = adsCustomerId && ids.includes(adsCustomerId) ? [adsCustomerId] : [];
  return linkMatch(client, "GOOGLE_ADS", target.agencyLoginId, ids, typed);
}

function adsStatusResult(status: AdsLinkStatus): RowResult {
  if (status === "ACTIVE") return result("DONE");
  if (status === "PENDING") return result("WAITING", "Link request sent: waiting for the client to accept it");
  if (status === "REFUSED") return result("WAITING", "The client declined the link request");
  return result("WAITING", "No active link request");
}

// Agency details for the Ads id. A rejected id is never re-sent until the client submits one again.
const ADS_REJECTED = "Google rejected this Ads id";
const ADS_TAKEN = "That Google Ads id belongs to another client";

/** Ads, manager mode: the link from the agency's own manager; a request not sent yet is (re)sent once allowed. */
async function checkAdsManager({ client, adsCustomerId, detail }: Ctx): Promise<RowResult> {
  if (!adsCustomerId) return result("WAITING", detail === ADS_TAKEN ? ADS_TAKEN : null);
  const onClient = (await clientExternalIds(client.id, "GOOGLE_ADS")).includes(adsCustomerId);
  if (!onClient && detail?.startsWith(ADS_REJECTED)) return result("WAITING", detail);
  if (!onClient && !outboundAllowed("ads", adsCustomerId)) return result("WAITING", "Link request not sent yet");
  const manager = await agencyManagerLogin(client.agencyId);
  try {
    if (!onClient) return adsStatusResult((await sendAdsLinkRequestFrom(manager, client.id, adsCustomerId)).status);
    return adsStatusResult(await readAdsLinkStatusFrom(manager, client.id, adsCustomerId));
  } catch (err) {
    if (err instanceof DataSourceIdTakenError) {
      await prisma.clientAccessItem.updateMany({ where: { clientAccountId: client.id, item: "ADS" }, data: { adsCustomerId: null } });
      return result("WAITING", ADS_TAKEN);
    }
    if (err instanceof AdsLinkError) return result("WAITING", `${ADS_REJECTED}: ${err.message}`.slice(0, 300));
    throw err;
  }
}

async function checkRow(view: AccessItemView, ctx: Ctx): Promise<RowResult> {
  const item = view.item as Exclude<AccessItemKey, "WORDPRESS">;
  const target = view.target;
  if (target.kind === "waiting") {
    return result(RECONNECT_REASONS.has(target.agencyReason) ? "PROBLEM" : "WAITING", target.agencyReason);
  }
  const manager = target.kind === "manager";
  try {
    if (target.kind === "manager") return await checkAdsManager(ctx);
    if (!("agencyLoginId" in target)) return result("WAITING");
    if (item === "GBP") return await checkGbp(ctx, target);
    if (item === "GSC") return await checkGsc(ctx, target);
    if (item === "GA") return await checkGa(ctx, target);
    return await checkAdsEmail(ctx, target);
  } catch (err) {
    return problemFor(item, err, manager);
  }
}

async function clientRow(clientAccountId: string): Promise<Client | null> {
  return prisma.clientAccount.findUnique({
    where: { id: clientAccountId },
    select: { id: true, agencyId: true, businessName: true, website: true },
  });
}

async function writeResult(clientAccountId: string, item: AccessItemKey, r: RowResult, now: Date): Promise<void> {
  // A row the client skipped or the agency turned off meanwhile keeps its state.
  await prisma.clientAccessItem.updateMany({
    where: { clientAccountId, item, state: { notIn: CLOSED } },
    data: { state: r.state, detail: r.detail, checkedAt: now, doneAt: r.state === "DONE" ? now : null },
  });
}

/**
 * Check the open rows (not DONE / SKIPPED / OFF), each in its own try. A row checked in the
 * last 60 s is skipped; `force` (the agency's Refresh) lowers that to 10 s. WordPress has no
 * background check: it is checked when the client submits it.
 */
export async function checkAccess(
  clientAccountId: string,
  opts: { items?: AccessItemKey[]; force?: boolean; now?: Date } = {},
): Promise<AccessItemView[]> {
  const client = await clientRow(clientAccountId);
  if (!client) return [];
  const now = opts.now ?? new Date();
  const gap = opts.force ? FORCE_GAP_MS : GAP_MS;
  const views = await loadAccessItems(client.agencyId, clientAccountId);
  const rows = await prisma.clientAccessItem.findMany({ where: { clientAccountId }, select: { item: true, checkedAt: true, adsCustomerId: true } });

  let checked = 0;
  for (const view of views) {
    if (view.item === "WORDPRESS" || CLOSED.includes(view.state)) continue;
    if (opts.items && !opts.items.includes(view.item)) continue;
    const row = rows.find((r) => r.item === view.item);
    if (row?.checkedAt && now.getTime() - new Date(row.checkedAt).getTime() < gap) continue;
    const r = await checkRow(view, { client, adsCustomerId: row?.adsCustomerId ?? null, detail: view.detail });
    await writeResult(clientAccountId, view.item, r, now);
    checked++;
  }
  return checked ? loadAccessItems(client.agencyId, clientAccountId) : views;
}

const ADS_ID_ERROR = "A Google Ads customer id has 10 digits";
const ADS_ID_REFUSED = "We couldn't use this customer id. Check the number or ask your agency.";

/** The client typed their Ads customer id (manager mode sends the link request; email mode checks). */
export async function submitAdsCustomerId(
  clientAccountId: string,
  raw: string,
): Promise<{ ok: true; state: AccessState } | { ok: false; error: string }> {
  const id = (raw ?? "").replace(/\D/g, "");
  if (id.length !== 10) return { ok: false, error: ADS_ID_ERROR };
  const client = await clientRow(clientAccountId);
  if (!client) return { ok: false, error: "Not found" };
  const view = (await loadAccessItems(client.agencyId, clientAccountId)).find((v) => v.item === "ADS");
  if (!view || view.state === "OFF") return { ok: false, error: "Not available" };
  if (view.state === "DONE") return { ok: false, error: "This is already done" };
  // Typing an id un-skips a skipped row (and the service is used again), like "undo".
  if (view.state === "SKIPPED") await setItemSkipped(client.agencyId, clientAccountId, "ADS", false, "client");
  const now = new Date();
  const write = (r: RowResult, extra: Record<string, unknown> = {}) =>
    prisma.clientAccessItem.updateMany({
      where: { clientAccountId, item: "ADS", state: { notIn: ["DONE", "OFF"] } },
      data: { state: r.state, detail: r.detail, doneAt: r.state === "DONE" ? now : null, ...extra },
    });
  const taken = async () => {
    await write(result("WAITING", ADS_TAKEN), { adsCustomerId: null, checkedAt: now });
    return { ok: false as const, error: ADS_ID_REFUSED };
  };
  try {
    await assertAdsIdFree(clientAccountId, id);
  } catch (err) {
    if (err instanceof DataSourceIdTakenError) return taken();
    throw err;
  }
  // The id this row held before (a re-type): once the new one is accepted, the earlier one is
  // retired from the client so a mistyped id isn't left pending in the agency's name.
  const previous = (
    await prisma.clientAccessItem.findUnique({
      where: { clientAccountId_item: { clientAccountId, item: "ADS" } },
      select: { adsCustomerId: true },
    })
  )?.adsCustomerId;
  const retirePrevious = async () => {
    if (previous && previous !== id) await retireReplacedAdsId(clientAccountId, previous);
  };
  // A new submit clears any earlier rejection, so the request may be sent again.
  await write(result("WAITING"), { adsCustomerId: id, checkedAt: null, skippedByClient: false });

  if (view.target.kind === "manager") {
    let r: RowResult;
    try {
      // Refused before the agency login is touched.
      assertOutboundAllowed("ads", id);
      r = adsStatusResult((await sendAdsLinkRequestFrom(await agencyManagerLogin(client.agencyId), clientAccountId, id)).status);
      await retirePrevious();
    } catch (err) {
      if (err instanceof OutboundBlockedError) r = result("WAITING", "Link request not sent yet");
      else if (err instanceof DataSourceIdTakenError) return taken();
      else if (err instanceof AdsLinkError) {
        await write(result("WAITING", `${ADS_REJECTED}: ${err.message}`.slice(0, 300)), { checkedAt: now });
        return { ok: false, error: "Google didn't accept this customer id. Check the number." };
      } else r = problemFor("ADS", err, true);
    }
    await write(r, { checkedAt: now });
    return { ok: true, state: r.state };
  }
  if (view.target.kind === "email") {
    const after = (await checkAccess(clientAccountId, { items: ["ADS"], force: true, now })).find((v) => v.item === "ADS");
    await retirePrevious();
    return { ok: true, state: after?.state ?? "WAITING" };
  }
  return { ok: true, state: "WAITING" };
}
