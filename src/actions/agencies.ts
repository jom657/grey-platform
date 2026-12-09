"use server";

import { parseAccentColor } from "@/lib/agencies/accent";
import { revalidatePath } from "next/cache";
import { auth } from "@/lib/auth";
import prisma from "@/lib/prisma";
import { cookies } from "next/headers";
import { agencyScopeCookieOptions } from "@/lib/agencies/open-agency";
import { getConnectionSecrets, saveConnection, webhookTokenFor } from "@/lib/agencies/connections";
import { whatsappModeFor } from "@/lib/whatsapp/group-policy";
import { clearAgencyGoogleCache } from "@/lib/agencies/google";
import { agencyFixSelectors, reconcileAfterFix } from "@/lib/platform-health/after-fix";
import { pullAgencyGbpIds, pushAgencyGbpIds } from "@/lib/clients/sync-magnet";
import {
  AGENCY_SCOPE_COOKIE,
  DEFAULT_AGENCY_FEATURES,
  HOUSE_AGENCY_ID,
  TOOL_FEATURES,
  WHATSAPP_MODES,
  automationFeature,
  isSignInLinkService,
  type AgencyService,
  type AgencySummary,
  type WhatsappMode,
  NO_HOUSE_EXEMPTION,
  RUN_NOW_PERMISSIONS,
} from "@/lib/agencies/constants";
import { listAccounts } from "@/lib/callrail/client";
import { queueAgencyDriveFolder } from "@/lib/agencies/drive-folders";
import { agencyMapGridSpend } from "@/lib/map-grids/spend";
import {
  googleClientFor,
  googleReconnectNeeded,
  isAgencyGoogleService,
  type AgencyGoogleService,
} from "@/lib/agencies/google-oauth";
import {
  cancelClientSignInLink as cancelClientLink,
  cancelSignInLink,
  createReportingSignInLink,
  createSignInLink,
  hasWorkingConnection,
  hasWorkingGoogle,
  lastLinkSignIns,
  listOpenSignInLinks,
  signInLinkUrl,
} from "@/lib/agencies/sign-in-links";
import { checkWhapiToken } from "@/lib/whatsapp/provider/whapi";
import { teamMayConnectReportingLogin } from "@/lib/agency-workspace/team-access";
import { platformGoogleClient } from "@/lib/platform/google";

type Result = { ok: true } | { ok: false; error: string };

const PATH = "/admin/agencies";

async function currentRole(): Promise<string | null> {
  const session = await auth();
  if (!session?.user?.id) return null;
  const user = await prisma.user.findUnique({
    where: { id: session.user.id },
    select: { role: true },
  });
  return user?.role ?? null;
}

/** Agencies are managed by the whole Magnet team; clients never. */
async function requireAgencyManager(): Promise<void> {
  await requireTeam();
}

async function requireTeam(): Promise<void> {
  const role = await currentRole();
  if (role !== "ADMIN" && role !== "MANAGER" && role !== "MEMBER") throw new Error("Forbidden");
}

const clean = (v: string | null | undefined): string | null => v?.trim() || null;
/** One plain address: no display name, spaces, commas or line breaks. */
const REPLY_TO_RE = /^[^\s@,<>"]+@[^\s@,<>"]+\.[^\s@,<>"]+$/;

/** The switcher's choice. Display only; see getAgencyScope. Null = all agencies. */
export async function setAgencyScope(agencyId: string | null): Promise<void> {
  await requireTeam();
  const store = await cookies();
  if (!agencyId) {
    store.delete(AGENCY_SCOPE_COOKIE);
  } else {
    const agency = await prisma.agency.findUnique({ where: { id: agencyId }, select: { id: true } });
    if (!agency) throw new Error("Agency not found");
    store.set(AGENCY_SCOPE_COOKIE, agency.id, agencyScopeCookieOptions());
  }
  revalidatePath("/", "layout");
}

export async function listAgencies(): Promise<(AgencySummary & { clientCount: number })[]> {
  await requireTeam();
  const rows = await prisma.agency.findMany({
    orderBy: [{ kind: "asc" }, { name: "asc" }],
    select: {
      id: true,
      kind: true,
      name: true,
      brandName: true,
      _count: { select: { clients: true } },
    },
  });
  return rows.map(({ _count, ...a }) => ({ ...a, clientCount: _count.clients }));
}

export async function createAgency(input: {
  name: string;
  brandName: string;
  reportEmail?: string | null;
}): Promise<{ ok: true; id: string } | { ok: false; error: string }> {
  await requireAgencyManager();
  const name = clean(input.name);
  if (!name) return { ok: false, error: "Agency name is required" };
  try {
    const agency = await prisma.agency.create({
      data: {
        name,
        brandName: clean(input.brandName) ?? name,
        reportEmail: clean(input.reportEmail),
        kind: "WHITE_LABEL",
        features: DEFAULT_AGENCY_FEATURES,
      },
    });
    queueAgencyDriveFolder(agency.id);
    revalidatePath(PATH);
    return { ok: true, id: agency.id };
  } catch (e) {
    if ((e as { code?: string }).code === "P2002") {
      return { ok: false, error: "An agency with that name already exists" };
    }
    throw e;
  }
}

export async function updateAgency(
  id: string,
  patch: {
    name?: string;
    brandName?: string;
    logoUrl?: string | null;
    reportEmail?: string | null;
    replyToEmail?: string | null;
    accentColor?: string | null;
  },
): Promise<Result> {
  await requireAgencyManager();
  const data: {
    name?: string;
    brandName?: string;
    logoUrl?: string | null;
    reportEmail?: string | null;
    replyToEmail?: string | null;
    accentColor?: string | null;
  } = {};
  if (patch.name !== undefined) {
    const name = clean(patch.name);
    if (!name) return { ok: false, error: "Agency name is required" };
    data.name = name;
  }
  if (patch.brandName !== undefined) {
    const brandName = clean(patch.brandName);
    if (!brandName) return { ok: false, error: "Brand name is required" };
    data.brandName = brandName;
  }
  if (patch.logoUrl !== undefined) data.logoUrl = clean(patch.logoUrl);
  if (patch.reportEmail !== undefined) data.reportEmail = clean(patch.reportEmail);
  if (patch.replyToEmail !== undefined) {
    // Written into the Reply-To header of client email (Task E1): one plain address.
    const replyTo = clean(patch.replyToEmail)?.toLowerCase() ?? null;
    if (replyTo && !REPLY_TO_RE.test(replyTo)) return { ok: false, error: "Enter a valid reply-to email address" };
    data.replyToEmail = replyTo;
  }
  if (patch.accentColor !== undefined) {
    try {
      data.accentColor = parseAccentColor(patch.accentColor);
    } catch (e) {
      return { ok: false, error: (e as Error).message };
    }
  }
  try {
    await prisma.agency.update({ where: { id }, data });
  } catch (e) {
    if ((e as { code?: string }).code === "P2002") {
      return { ok: false, error: "An agency with that name already exists" };
    }
    throw e;
  }
  // A reply-to is the Fix for "client email off": re-check it now.
  if (patch.replyToEmail !== undefined) await reconcileAfterFix([`sender:${id}`]);
  revalidatePath(PATH);
  revalidatePath(`${PATH}/${id}`);
  return { ok: true };
}

/** Choose an agency's tools and automations. Unknown keys are dropped. */
export async function setAgencyFeatures(id: string, features: string[]): Promise<Result> {
  await requireAgencyManager();
  const agency = await prisma.agency.findUnique({ where: { id }, select: { kind: true, features: true } });
  if (!agency) return { ok: false, error: "Agency not found" };
  if (agency.kind === "HOUSE") {
    // The house agency has every feature (agencyHasFeature) except the no-exemption ones,
    // which it switches on and off like any agency. Everything else stays as stored.
    const keep = agency.features.filter((f) => !NO_HOUSE_EXEMPTION.includes(f) && !RUN_NOW_PERMISSIONS.includes(f));
    const chosen = [...new Set(features)].filter(
      (f) => NO_HOUSE_EXEMPTION.includes(f) || RUN_NOW_PERMISSIONS.includes(f),
    );
    await prisma.agency.update({ where: { id }, data: { features: [...keep, ...chosen] } });
    revalidatePath(PATH);
    revalidatePath(`${PATH}/${id}`);
    revalidatePath("/", "layout");
    return { ok: true };
  }
  const automations = await prisma.automation.findMany({ select: { key: true } });
  const known = new Set<string>([...TOOL_FEATURES, ...RUN_NOW_PERMISSIONS, ...automations.map((a) => automationFeature(a.key))]);
  const saved = [...new Set(features)].filter((f) => known.has(f));
  await prisma.agency.update({ where: { id }, data: { features: saved } });
  // Analytics only gets an agency's GBP ids while it has GBP turned on.
  if (saved.includes("tool:gbp")) await pushAgencyGbpIds(id).catch(() => {});
  else await pullAgencyGbpIds(id).catch(() => {});
  revalidatePath(PATH);
  revalidatePath(`${PATH}/${id}`);
  revalidatePath("/", "layout");
  return { ok: true };
}

export async function deleteAgency(id: string): Promise<Result> {
  await requireAgencyManager();
  if (id === HOUSE_AGENCY_ID) return { ok: false, error: "The house agency can't be deleted" };
  const agency = await prisma.agency.findUnique({
    where: { id },
    select: { _count: { select: { clients: true } } },
  });
  if (!agency) return { ok: false, error: "Agency not found" };
  if (agency._count.clients > 0) {
    return { ok: false, error: "Move this agency's clients first" };
  }
  await prisma.agency.delete({ where: { id } });
  revalidatePath(PATH);
  return { ok: true };
}

function webhookUrl(connectionId: string, service: string): string | null {
  const base = (process.env.NEXT_PUBLIC_APP_URL ?? "").replace(/\/$/, "");
  const t = webhookTokenFor(connectionId);
  if (service === "CALLRAIL") return `${base}/api/integrations/callrail/webhooks/${connectionId}?t=${t}`;
  if (service === "WHATSAPP") return `${base}/api/whatsapp/webhook/agency/${connectionId}?t=${t}`;
  return null;
}

/** Which grey-capable services this agency runs on the grey account (no own row, grey connected). */
async function greyServices(agencyId: string, own: string[]): Promise<string[]> {
  const out: string[] = [];
  for (const service of ["GOOGLE_GBP", "GOOGLE_GMAIL", "GOOGLE_DRIVE"] as const) {
    if (!own.includes(service) && (await hasWorkingGoogle(agencyId, service))) out.push(service);
  }
  return out;
}

export type AgencyDetail = NonNullable<Awaited<ReturnType<typeof getAgencyDetail>>>;

export async function getAgencyDetail(id: string) {
  await requireAgencyManager();
  const agency = await prisma.agency.findUnique({
    where: { id },
    select: {
      id: true,
      kind: true,
      name: true,
      brandName: true,
      logoUrl: true,
      reportEmail: true,
      replyToEmail: true,
      accentColor: true,
      features: true,
      _count: { select: { clients: true } },
    },
  });
  if (!agency) return null;
  const connections = await prisma.agencyConnection.findMany({
    where: { agencyId: id },
    select: { id: true, service: true, label: true, status: true, lastError: true, oauthClientId: true, updatedAt: true },
  });
  const [openLinks, linkSignIns] = await Promise.all([listOpenSignInLinks(id), lastLinkSignIns(id)]);
  const automations = await prisma.automation.findMany({
    orderBy: { name: "asc" },
    select: { key: true, name: true },
  });
  const leadProblems = await prisma.callrailLead.findMany({
    where: {
      clientAccount: { agencyId: id },
      OR: [{ status: { in: ["FAILED", "SKIPPED"] } }, { status: "PENDING", error: { not: null } }],
    },
    orderBy: { callStartedAt: "desc" },
    take: 10,
    select: {
      id: true,
      status: true,
      error: true,
      callStartedAt: true,
      clientAccount: { select: { businessName: true } },
    },
  });
  return {
    ...agency,
    connections: connections.map(({ updatedAt, oauthClientId, ...c }) => {
      // Saved within minutes of a link being used means the agency signed in through it.
      const usedAt = linkSignIns[c.service];
      const viaLink = !!usedAt && Math.abs(updatedAt.getTime() - usedAt.getTime()) < 5 * 60_000;
      return {
        ...c,
        // A Google grant not made on the platform OAuth client: the resolver refuses it (B4).
        reconnectNeeded: c.status === "CONNECTED" && googleReconnectNeeded(c.service, oauthClientId),
        webhookUrl: webhookUrl(c.id, c.service),
        connectedViaLinkAt: viaLink ? usedAt.toISOString() : null,
      };
    }),
    openLinks: openLinks.map((l) => ({ ...l, expiresAt: l.expiresAt.toISOString(), createdAt: l.createdAt.toISOString() })),
    leadProblems,
    automations,
    // No login of its own for these, so they run on the platform grey account (if connected).
    onPlatform: await greyServices(id, connections.map((c) => c.service)),
    whatsappMode: connections.some((c) => c.service === "WHATSAPP") ? await whatsappModeFor(id) : null,
    // Team only (this page); the agency portal doesn't show it.
    mapGridSpend: await agencyMapGridSpend(id),
  };
}

/** Every agency connects its own logins (Magnet included, Task B0); only a missing agency is refused. */
async function refuseMissing(agencyId: string): Promise<Result | null> {
  const agency = await prisma.agency.findUnique({ where: { id: agencyId }, select: { id: true } });
  return agency ? null : { ok: false, error: "Agency not found" };
}

export async function saveWhatsappConnection(agencyId: string, token: string): Promise<Result> {
  await requireAgencyManager();
  const refused = await refuseMissing(agencyId);
  if (refused) return refused;
  const trimmed = token.trim();
  if (trimmed.length < 20) {
    return { ok: false, error: "Token looks too short. Check the value from Whapi." };
  }
  const check = await checkWhapiToken(trimmed);
  if (!check.ok) return { ok: false, error: "Whapi rejected this token" };
  // Replacing the token keeps the number's mode; a new number starts READ_ONLY.
  const mode = await whatsappModeFor(agencyId);
  await saveConnection(agencyId, "WHATSAPP", { token: trimmed, mode }, check.phone);
  revalidatePath(`${PATH}/${agencyId}`);
  return { ok: true };
}

/**
 * READ_ONLY (default) or FULL (the team runs the number: sends, system
 * messages, /task, pin). Platform admins only, since FULL lets the team speak
 * from the agency's number.
 */
export async function setWhatsappMode(agencyId: string, mode: WhatsappMode): Promise<Result> {
  if ((await currentRole()) !== "ADMIN") return { ok: false, error: "Only a platform admin can change this" };
  if (!(WHATSAPP_MODES as readonly string[]).includes(mode)) return { ok: false, error: "Unknown mode" };
  const row = await prisma.agencyConnection.findUnique({
    where: { agencyId_service: { agencyId, service: "WHATSAPP" } },
    select: { label: true },
  });
  if (!row) return { ok: false, error: "Connect the WhatsApp number first" };
  const secrets = await getConnectionSecrets(agencyId, "WHATSAPP").catch(() => null);
  if (!secrets?.token) return { ok: false, error: "Reconnect the WhatsApp number first" };
  await saveConnection(agencyId, "WHATSAPP", { ...secrets, mode }, row.label);
  revalidatePath(`${PATH}/${agencyId}`);
  return { ok: true };
}

/**
 * The agency's own LSA portal session (the session name the Claude sidecar keeps
 * for it). Portal sync (Mark Booked / Archive in Google) runs only for agencies
 * with one, and only on their own session.
 */
export async function saveLsaPortalConnection(agencyId: string, session: string): Promise<Result> {
  await requireAgencyManager();
  const refused = await refuseMissing(agencyId);
  if (refused) return refused;
  const trimmed = session.trim();
  if (!/^[A-Za-z0-9._-]{2,64}$/.test(trimmed)) {
    return { ok: false, error: "Use the sidecar's session name (letters, numbers, dots, dashes)" };
  }
  // A session is one agency's Google login in the sidecar: never shared.
  const label = `Session ${trimmed}`;
  const taken = await prisma.agencyConnection.findFirst({
    where: { service: "LSA_PORTAL", label: { equals: label, mode: "insensitive" }, agencyId: { not: agencyId } },
    select: { id: true },
  });
  if (taken) return { ok: false, error: "Another agency already uses this session name" };
  await saveConnection(agencyId, "LSA_PORTAL", { session: trimmed }, label);
  revalidatePath(`${PATH}/${agencyId}`);
  return { ok: true };
}

export async function saveCallrailConnection(agencyId: string, apiKey: string): Promise<Result> {
  await requireAgencyManager();
  const refused = await refuseMissing(agencyId);
  if (refused) return refused;
  const trimmed = apiKey.trim();
  if (!trimmed) return { ok: false, error: "API key is required" };
  let label: string;
  try {
    label = (await listAccounts(trimmed)).map((a) => a.name).join(", ");
  } catch {
    return { ok: false, error: "CallRail rejected this API key" };
  }
  await saveConnection(agencyId, "CALLRAIL", { apiKey: trimmed }, label);
  revalidatePath(`${PATH}/${agencyId}`);
  return { ok: true };
}

/**
 * A link the agency opens to connect its reporting login (Google Analytics and Search
 * Console) itself, without a platform login. Active ADMIN or MANAGER only, the same
 * rule as starting the reporting login here. Shown once; only its hash is kept.
 */
export async function createAgencyReportingSignInLink(
  agencyId: string,
): Promise<{ ok: true; url: string; expiresAt: string } | { ok: false; error: string }> {
  const session = await auth();
  const userId = session?.user?.id;
  if (!userId || !(await teamMayConnectReportingLogin(userId))) {
    return { ok: false, error: "Only admins and managers can make this link" };
  }
  const refused = await refuseMissing(agencyId);
  if (refused && !refused.ok) return refused;
  if (!platformGoogleClient()) return { ok: false, error: "Google sign-in isn't set up in this environment" };
  const { token, expiresAt } = await createReportingSignInLink({ agencyId, createdById: userId });
  // Nothing on the agency page lists reporting links, so no revalidate (it only re-rendered the page).
  return { ok: true, url: signInLinkUrl(token), expiresAt: expiresAt.toISOString() };
}

/** A link the agency opens to sign in to Google itself. Shown once; only its hash is kept. */
export async function createAgencySignInLink(
  agencyId: string,
  service: AgencyGoogleService,
  managerCustomerId?: string | null,
): Promise<{ ok: true; url: string; expiresAt: string } | { ok: false; error: string }> {
  const session = await auth();
  await requireAgencyManager();
  if (!session?.user?.id) return { ok: false, error: "Sign in again" };
  if (!isAgencyGoogleService(service)) return { ok: false, error: "Unknown service" };
  // The sign-in link page only opens GBP and Ads logins.
  if (!isSignInLinkService(service)) return { ok: false, error: "Sign-in links work for GBP and Google Ads only" };
  const refused = await refuseMissing(agencyId);
  if (refused && !refused.ok) return refused;
  const mcid = (managerCustomerId ?? "").replace(/\D/g, "");
  if (service === "GOOGLE_ADS" && !mcid) {
    return { ok: false, error: "Enter the agency's Google Ads manager account ID first" };
  }
  if (await hasWorkingConnection(agencyId, service)) {
    return { ok: false, error: "This login is already connected. Disconnect it first to let the agency use another account." };
  }
  if (!googleClientFor(service)) return { ok: false, error: "Google sign-in isn't set up in this environment" };
  const { token, expiresAt } = await createSignInLink({
    agencyId,
    service,
    managerCustomerId: service === "GOOGLE_ADS" ? mcid : null,
    createdById: session.user.id,
  });
  revalidatePath(`${PATH}/${agencyId}`);
  return { ok: true, url: signInLinkUrl(token), expiresAt: expiresAt.toISOString() };
}

// The team action that creates a per-client sign-in link is sendClientSignInLink
// in src/actions/data-sources.ts (one action; it returns the link and emails nobody).

export async function cancelClientSignInLink(clientAccountId: string, linkId: string): Promise<Result> {
  await requireTeam();
  await cancelClientLink(linkId, clientAccountId);
  return { ok: true };
}

export async function cancelAgencySignInLink(agencyId: string, linkId: string): Promise<Result> {
  await requireAgencyManager();
  await cancelSignInLink(linkId, agencyId);
  revalidatePath(`${PATH}/${agencyId}`);
  return { ok: true };
}

export async function disconnectAgencyService(
  agencyId: string,
  service: AgencyService,
): Promise<Result> {
  await requireAgencyManager();
  await prisma.agencyConnection.deleteMany({ where: { agencyId, service } });
  clearAgencyGoogleCache();
  if (service === "GOOGLE_GBP") await pullAgencyGbpIds(agencyId).catch(() => {});
  // A removed login takes its problem with it (and may turn client email off).
  await reconcileAfterFix(agencyFixSelectors(agencyId));
  revalidatePath(`${PATH}/${agencyId}`);
  return { ok: true };
}
