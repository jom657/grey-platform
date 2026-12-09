// What the agency's own Settings page reads about the agency (Agency is a platform-only model, so
// this reads it with prisma, given the session's agency id). Only fields the agency may see:
// no internal name or kind, no error text, no OAuth client ids, no spend, no caller details. The
// accounts tab carries the agency's own webhook URLs (it pastes them into CallRail / Whapi).
import prisma from "@/lib/prisma";
import { tenantDb } from "@/lib/tenant/db";
import { connectionNeedsReconnect, greyServices } from "@/lib/agencies/grey-services";
import { agencyWebhookUrl } from "@/lib/agencies/connections";
import { whatsappModeFor } from "@/lib/whatsapp/group-policy";

export async function loadPortalAgencySettings(agencyId: string) {
  const agency = await prisma.agency.findUnique({
    where: { id: agencyId },
    select: {
      id: true,
      brandName: true,
      logoUrl: true,
      reportEmail: true,
      replyToEmail: true,
      accentColor: true,
      features: true,
    },
  });
  if (!agency) return null;
  const [connections, automations] = await Promise.all([
    prisma.agencyConnection.findMany({
      where: { agencyId },
      select: { service: true, label: true, status: true, oauthClientId: true },
    }),
    prisma.automation.findMany({ orderBy: { name: "asc" }, select: { key: true, name: true } }),
  ]);
  const own = connections.map((c) => c.service);
  // Services running on the platform grey account (no login of its own): shown as managed for you.
  const onPlatform = await greyServices(agencyId, own);
  return {
    ...agency,
    connections: connections.map((c) => ({
      service: c.service,
      label: c.label,
      status: connectionNeedsReconnect(c.service, c.status, c.oauthClientId) ? "BROKEN" : String(c.status),
    })),
    onPlatform,
    automations,
  };
}

/**
 * The agency's own Connected accounts tab: its logins (no error text, no OAuth client id, no
 * sign-in links), which services run on the grey account (shown as managed, never its address),
 * the WhatsApp mode (read-only there) and its reporting logins (its own Google addresses).
 */
export async function loadPortalAccounts(agencyId: string) {
  const [connections, reportingLogins, leadProblems] = await Promise.all([
    prisma.agencyConnection.findMany({
      where: { agencyId },
      select: { id: true, service: true, label: true, status: true, oauthClientId: true },
    }),
    prisma.agencyGoogleLogin.findMany({
      where: { agencyId },
      select: { id: true, accountEmail: true, status: true },
      orderBy: { createdAt: "asc" },
    }),
    // Call leads that didn't reach the client's group: view only, allow-listed (no error text,
    // no caller name or number). CallrailLead is a tenant model: tenantDb scopes it to the agency.
    tenantDb(agencyId).callrailLead.findMany({
      where: {
        OR: [{ status: { in: ["FAILED", "SKIPPED"] } }, { status: "PENDING", error: { not: null } }],
      },
      orderBy: { callStartedAt: "desc" },
      take: 10,
      select: { id: true, status: true, callStartedAt: true, clientAccount: { select: { businessName: true } } },
    }),
  ]);
  const own = connections.map((c) => c.service);
  return {
    agency: {
      id: agencyId,
      connections: connections.map((c) => ({
        service: c.service,
        label: c.label,
        status: String(c.status),
        reconnectNeeded: connectionNeedsReconnect(c.service, c.status, c.oauthClientId),
        webhookUrl: agencyWebhookUrl(c.id, c.service),
      })),
      onPlatform: await greyServices(agencyId, own),
      whatsappMode: own.includes("WHATSAPP") ? await whatsappModeFor(agencyId) : null,
      leadProblems: leadProblems.map((l) => ({
        id: l.id,
        status: String(l.status),
        callStartedAt: l.callStartedAt,
        clientAccount: { businessName: l.clientAccount.businessName },
      })),
    },
    reportingLogins: reportingLogins.map((l) => ({ id: l.id, accountEmail: l.accountEmail, status: String(l.status) })),
  };
}

/**
 * The agency's own logins that need reconnecting (BROKEN, or made on an old Google app), for the
 * Clients page. An agency viewer doesn't get LSA_PORTAL (the team sets that session up; its row is
 * hidden in portal mode).
 */
export async function loadBrokenOwnLogins(agencyId: string, viewer: "agency" | "team"): Promise<string[]> {
  const rows = await prisma.agencyConnection.findMany({
    where: { agencyId },
    select: { service: true, status: true, oauthClientId: true },
  });
  return rows
    .filter((c) => viewer === "team" || c.service !== "LSA_PORTAL")
    .filter((c) => c.status === "BROKEN" || connectionNeedsReconnect(c.service, c.status, c.oauthClientId))
    .map((c) => c.service);
}
