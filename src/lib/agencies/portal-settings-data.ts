// What the agency's own Settings page reads about the agency (Agency is a platform-only model, so
// this reads it with prisma, given the session's agency id). Only fields the agency may see:
// no internal name or kind, no error text, no OAuth client ids, no webhook URLs, no spend.
import prisma from "@/lib/prisma";
import { connectionNeedsReconnect, greyServices } from "@/lib/agencies/grey-services";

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
