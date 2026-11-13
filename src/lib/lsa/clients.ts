import prisma from "@/lib/prisma";

/**
 * White-label LSA accounts. Their ids are withheld from analytics, so everything
 * that lists LSA accounts from the magnet table adds these from the hub.
 * `ready` means our ticks may run for it: an active client whose agency has the
 * tool and a working Google Ads connection.
 */
/** Ids are stored with and without dashes, so compare digits. */
export function lsaDigits(id: string): string {
  return id.replace(/\D/g, "");
}

export type WhiteLabelLsaRow = {
  agencyId: string;
  clientAccountId: string;
  magnetClientId: number | null;
  businessName: string;
  lsaCustomerId: string;
  active: boolean;
  hasFeature: boolean;
  ready: boolean;
};

export async function whiteLabelLsaRows(): Promise<WhiteLabelLsaRow[]> {
  const clients = await prisma.clientAccount.findMany({
    where: { agency: { kind: "WHITE_LABEL" }, lsaCustomerId: { not: null } },
    select: {
      id: true,
      agencyId: true,
      magnetClientId: true,
      businessName: true,
      status: true,
      lsaCustomerId: true,
      agency: {
        select: {
          features: true,
          connections: {
            where: { service: "GOOGLE_ADS", status: "CONNECTED" },
            select: { id: true },
          },
        },
      },
    },
  });
  return clients.flatMap((c) => {
    const active = c.status === "ACTIVE";
    const hasFeature = c.agency.features.includes("tool:lsa");
    const ready = active && hasFeature && c.agency.connections.length > 0;
    return (c.lsaCustomerId ?? "")
      .split(",")
      .map((id) => id.trim())
      .filter(Boolean)
      .map((lsaCustomerId) => ({
        agencyId: c.agencyId,
        clientAccountId: c.id,
        magnetClientId: c.magnetClientId,
        businessName: c.businessName,
        lsaCustomerId,
        active,
        hasFeature,
        ready,
      }));
  });
}

export async function readyWhiteLabelLsaIds(): Promise<Set<string>> {
  return new Set((await whiteLabelLsaRows()).filter((r) => r.ready).map((r) => r.lsaCustomerId));
}
