// What the agency's own Settings page reads about the agency (Agency is a platform-only model, so
// this reads it with prisma, given the session's agency id). Only fields the agency may see:
// no error text, no OAuth client ids, no webhook URLs, no spend.
import prisma from "@/lib/prisma";
import { hasWorkingGoogle } from "@/lib/agencies/sign-in-links";
import { googleReconnectNeeded } from "@/lib/agencies/google-oauth";

export async function loadPortalAgencySettings(agencyId: string) {
  const agency = await prisma.agency.findUnique({
    where: { id: agencyId },
    select: {
      id: true,
      kind: true,
      name: true,
      brandName: true,
      reportEmail: true,
      replyToEmail: true,
      accentColor: true,
      features: true,
      _count: { select: { clients: true } },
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
  const onPlatform: string[] = [];
  for (const service of ["GOOGLE_GBP", "GOOGLE_GMAIL", "GOOGLE_DRIVE"] as const) {
    if (!own.includes(service) && (await hasWorkingGoogle(agencyId, service))) onPlatform.push(service);
  }
  return {
    ...agency,
    connections: connections.map((c) => ({
      service: c.service,
      label: c.label,
      status: c.status === "CONNECTED" && googleReconnectNeeded(c.service, c.oauthClientId) ? "BROKEN" : String(c.status),
    })),
    onPlatform,
    automations,
  };
}
