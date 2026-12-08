"use server";

// Client access page, agency side (spec "The agency side"): the Access panel's data and buttons.
// Team entry points (team*, getTeamAccessPanel): an active ADMIN or MANAGER, and the client must
// belong to the agency named in the call. Portal entry points (portal*, getPortalAccessPanel):
// portalAuth() reads (a team MEMBER may look), requirePortalWrite() writes (a MEMBER is refused), and
// the client is found through tenantDb(the caller's agency) first; another agency's id is Forbidden.
// The link helpers trust their caller, so nothing below reaches them before that check.
import { revalidatePath } from "next/cache";
import { portalAuth, type PortalContext } from "@/lib/auth";
import { requireAdminOrManager } from "@/lib/agents/auth";
import { teamMayConnectReportingLogin } from "@/lib/agency-workspace/team-access";
import { TEAM_READ_ONLY, requirePortalWrite } from "@/lib/portal/write-guard";
import { tenantDb } from "@/lib/tenant/db";
import { OutboundBlockedError } from "@/lib/platform/outbound";
import { resetItem, setItemSkipped } from "@/lib/client-access/items";
import { buildAccessPanel, newPanelLink, panelLink, type AccessPanel, type AccessPanelLink } from "@/lib/client-access/panel";
import { sendAccessLinkEmail } from "@/lib/client-access/email";
import { ACCESS_ITEMS, type AccessItemKey } from "@/lib/client-access/types";

export type { AccessPanel, AccessPanelItem, AccessPanelLink } from "@/lib/client-access/panel";

type Fail = { ok: false; error: string };
type Result<T extends object = object> = ({ ok: true } & T) | Fail;

/** The authorized caller: which agency and client, and who acts (null = read-only). */
type Caller = { agencyId: string; clientAccountId: string; userId: string | null };

const SAFE_MODE = "Safe mode is on, so the email wasn't sent";
const NO_SENDER = "Email isn't set up for this agency yet: connect its Gmail or set a reply-to address";

function revalidate(agencyId: string, clientAccountId: string) {
  revalidatePath(`/portal/clients/${clientAccountId}`);
  revalidatePath(`/admin/agencies/${agencyId}/clients/${clientAccountId}`);
  revalidatePath("/portal");
  revalidatePath(`/admin/agencies/${agencyId}`);
}

const isItem = (item: unknown): item is AccessItemKey => typeof item === "string" && (ACCESS_ITEMS as string[]).includes(item);

async function ownedClient(agencyId: string, clientAccountId: unknown): Promise<string | null> {
  if (typeof clientAccountId !== "string" || !clientAccountId) return null;
  const client = await tenantDb(agencyId).clientAccount.findFirst({ where: { id: clientAccountId }, select: { id: true } });
  return client?.id ?? null;
}

// ---- auth ------------------------------------------------------------------------------------

/** Team: requireAdminOrManager (any team role) narrowed to an active ADMIN or MANAGER. */
async function teamClient(agencyId: unknown, clientAccountId: unknown): Promise<Caller | Fail> {
  let userId: string;
  try {
    userId = (await requireAdminOrManager()).userId;
  } catch (err) {
    // requireAdminOrManager redirects (rethrown) when signed out and throws "Forbidden: ..." for a non-team role.
    if (err instanceof Error && err.message.startsWith("Forbidden")) return { ok: false, error: "Forbidden" };
    throw err;
  }
  if (!(await teamMayConnectReportingLogin(userId))) return { ok: false, error: "Forbidden" };
  if (typeof agencyId !== "string" || !agencyId) return { ok: false, error: "Not found" };
  const id = await ownedClient(agencyId, clientAccountId);
  if (!id) return { ok: false, error: "Not found" };
  return { agencyId, clientAccountId: id, userId };
}

/** Portal read: `me` from portalAuth(); a read-only team viewer reads with no acting user. */
async function portalReader(me: PortalContext | null, clientAccountId: unknown): Promise<Caller | Fail> {
  if (!me) return { ok: false, error: "Please sign in again." };
  const id = await ownedClient(me.agencyId, clientAccountId);
  if (!id) return { ok: false, error: "Forbidden" };
  return { agencyId: me.agencyId, clientAccountId: id, userId: me.canWrite ? me.userId : null };
}

/** Portal write: `guard` from requirePortalWrite() (refuses a read-only team MEMBER). */
async function portalWriter(guard: Awaited<ReturnType<typeof requirePortalWrite>>, clientAccountId: unknown): Promise<Caller | Fail> {
  if (!guard.ok) return { ok: false, error: guard.error };
  const id = await ownedClient(guard.me.agencyId, clientAccountId);
  if (!id) return { ok: false, error: "Forbidden" };
  return { agencyId: guard.me.agencyId, clientAccountId: id, userId: guard.me.userId };
}

const failed = (c: Caller | Fail): c is Fail => "ok" in c;

const UNAVAILABLE = "Access isn't available right now. Try again in a minute.";

/** Next's redirect / notFound throws (digest "NEXT_..."): never swallowed. */
function rethrowNext(err: unknown): void {
  const digest = (err as { digest?: unknown } | null)?.digest;
  if (typeof digest === "string" && digest.startsWith("NEXT_")) throw err;
}

/**
 * Runs an entry point; an unexpected failure (a database hiccup, a link that won't decrypt, a
 * Google error outside a row's own try) becomes { ok: false } so the panel shows its unavailable
 * note instead of crashing the client page. Only the error message is logged (no tokens reach here).
 */
async function safely<T extends object>(label: string, fn: () => Promise<Result<T>>): Promise<Result<T>> {
  try {
    return await fn();
  } catch (err) {
    rethrowNext(err);
    console.error(`[client-access] ${label} failed`, err instanceof Error ? err.message : "error");
    return { ok: false, error: UNAVAILABLE };
  }
}

// ---- shared bodies ---------------------------------------------------------------------------

async function panelFor(c: Caller, refresh: unknown): Promise<Result<{ panel: AccessPanel }>> {
  const panel = await buildAccessPanel(c.agencyId, c.clientAccountId, { issueAs: c.userId, refresh: refresh === true });
  // Only the Refresh button (a click) revalidates; a plain read may run while a page renders.
  if (refresh === true) revalidate(c.agencyId, c.clientAccountId);
  return { ok: true, panel };
}

async function newLinkFor(c: Caller & { userId: string }): Promise<Result<{ link: AccessPanelLink }>> {
  const link = await newPanelLink(c.agencyId, c.clientAccountId, c.userId);
  revalidate(c.agencyId, c.clientAccountId);
  return { ok: true, link };
}

async function emailFor(c: Caller & { userId: string }): Promise<Result<{ sentTo: string }>> {
  const link = await panelLink(c.agencyId, c.clientAccountId, c.userId);
  if (!link) return { ok: false, error: "No access link" };
  let r;
  try {
    r = await sendAccessLinkEmail(c.clientAccountId, link.url);
  } catch (err) {
    if (err instanceof OutboundBlockedError) return { ok: false, error: SAFE_MODE };
    throw err;
  }
  revalidate(c.agencyId, c.clientAccountId);
  if (r.success) {
    const client = await tenantDb(c.agencyId).clientAccount.findFirst({ where: { id: c.clientAccountId }, select: { contactEmail: true } });
    return { ok: true, sentTo: client?.contactEmail?.trim() ?? "" };
  }
  if (r.noSender) return { ok: false, error: NO_SENDER };
  return { ok: false, error: r.error ?? "Email not sent" };
}

async function setOffFor(c: Caller, item: unknown, off: unknown): Promise<Result<{ panel: AccessPanel }>> {
  if (!isItem(item)) return { ok: false, error: "Unknown item" };
  if (typeof off !== "boolean") return { ok: false, error: "Invalid value" };
  await setItemSkipped(c.agencyId, c.clientAccountId, item, off, "agency");
  revalidate(c.agencyId, c.clientAccountId);
  return { ok: true, panel: await buildAccessPanel(c.agencyId, c.clientAccountId, { issueAs: c.userId }) };
}

async function resetFor(c: Caller, item: unknown): Promise<Result<{ panel: AccessPanel }>> {
  if (!isItem(item)) return { ok: false, error: "Unknown item" };
  await resetItem(c.agencyId, c.clientAccountId, item);
  revalidate(c.agencyId, c.clientAccountId);
  return { ok: true, panel: await buildAccessPanel(c.agencyId, c.clientAccountId, { issueAs: c.userId }) };
}

// Writers always have a user (team session, or requirePortalWrite's agency member).
const asWriter = (c: Caller) => c as Caller & { userId: string };

// ---- team ------------------------------------------------------------------------------------

export async function getTeamAccessPanel(agencyId: string, clientAccountId: string, refresh?: boolean): Promise<Result<{ panel: AccessPanel }>> {
  return safely("panel", async () => {
    const c = await teamClient(agencyId, clientAccountId);
    return failed(c) ? c : panelFor(c, refresh);
  });
}

export async function teamNewAccessLink(agencyId: string, clientAccountId: string): Promise<Result<{ link: AccessPanelLink }>> {
  return safely("new link", async () => {
    const c = await teamClient(agencyId, clientAccountId);
    return failed(c) ? c : newLinkFor(asWriter(c));
  });
}

export async function teamEmailAccessLink(agencyId: string, clientAccountId: string): Promise<Result<{ sentTo: string }>> {
  return safely("email link", async () => {
    const c = await teamClient(agencyId, clientAccountId);
    return failed(c) ? c : emailFor(asWriter(c));
  });
}

export async function teamSetAccessItemOff(
  agencyId: string,
  clientAccountId: string,
  item: AccessItemKey,
  off: boolean,
): Promise<Result<{ panel: AccessPanel }>> {
  return safely("turn off", async () => {
    const c = await teamClient(agencyId, clientAccountId);
    return failed(c) ? c : setOffFor(c, item, off);
  });
}

export async function teamResetAccessItem(agencyId: string, clientAccountId: string, item: AccessItemKey): Promise<Result<{ panel: AccessPanel }>> {
  return safely("reset", async () => {
    const c = await teamClient(agencyId, clientAccountId);
    return failed(c) ? c : resetFor(c, item);
  });
}

// ---- portal ----------------------------------------------------------------------------------

export async function getPortalAccessPanel(clientAccountId: string, refresh?: boolean): Promise<Result<{ panel: AccessPanel }>> {
  return safely("panel", async () => {
    const me = await portalAuth();
    const c = await portalReader(me, clientAccountId);
    if (failed(c)) return c;
    // Refresh runs checkAccess, which can accept GBP invitations, send Ads link requests and link
    // data sources: a write, so a read-only team MEMBER is refused (the UI shows why).
    if (refresh === true && me && !me.canWrite) return { ok: false, error: TEAM_READ_ONLY };
    return panelFor(c, refresh);
  });
}

export async function portalNewAccessLink(clientAccountId: string): Promise<Result<{ link: AccessPanelLink }>> {
  return safely("new link", async () => {
    const c = await portalWriter(await requirePortalWrite(), clientAccountId);
    return failed(c) ? c : newLinkFor(asWriter(c));
  });
}

export async function portalEmailAccessLink(clientAccountId: string): Promise<Result<{ sentTo: string }>> {
  return safely("email link", async () => {
    const c = await portalWriter(await requirePortalWrite(), clientAccountId);
    return failed(c) ? c : emailFor(asWriter(c));
  });
}

export async function portalSetAccessItemOff(clientAccountId: string, item: AccessItemKey, off: boolean): Promise<Result<{ panel: AccessPanel }>> {
  return safely("turn off", async () => {
    const c = await portalWriter(await requirePortalWrite(), clientAccountId);
    return failed(c) ? c : setOffFor(c, item, off);
  });
}

export async function portalResetAccessItem(clientAccountId: string, item: AccessItemKey): Promise<Result<{ panel: AccessPanel }>> {
  return safely("reset", async () => {
    const c = await portalWriter(await requirePortalWrite(), clientAccountId);
    return failed(c) ? c : resetFor(c, item);
  });
}
