// Which address each access row shows (spec "Which address each row shows"). Only the agency's own
// logins count: the platform grey account and grey Ads manager are never a target.
import prisma from "@/lib/prisma";
import { agencyHasFeature } from "@/lib/agencies/features";
import { getConnectionSecrets } from "@/lib/agencies/connections";
import type { AccessItemKey, AccessTarget } from "./types";

export { formatManagerId } from "./types";

function offeredFor(agency: { kind: string; features: string[] }): AccessItemKey[] {
  const has = (f: string) => agencyHasFeature(agency, f);
  const wp =
    agency.kind === "HOUSE" ||
    has("tool:content") ||
    has("tool:photos") ||
    agency.features.some((f) => f.startsWith("automation:blog") || f.startsWith("automation:photo"));
  const out: AccessItemKey[] = [];
  if (has("tool:gbp") || has("tool:analytics")) out.push("GBP");
  if (has("tool:analytics")) out.push("GSC", "GA");
  if (has("tool:lsa") || has("tool:analytics")) out.push("ADS");
  if (wp) out.push("WORDPRESS");
  return out;
}

/** Just the offered rows (no login or secret reads): the board's Access count, one query per agency. */
export async function offeredAccessItems(agencyId: string): Promise<AccessItemKey[]> {
  const agency = await prisma.agency.findUnique({ where: { id: agencyId }, select: { kind: true, features: true } });
  return agency ? offeredFor(agency) : [];
}

export async function accessTargets(
  agencyId: string,
): Promise<{ offered: AccessItemKey[]; targets: Record<AccessItemKey, AccessTarget> }> {
  const [agency, connected, anyLogin, adsRow] = await Promise.all([
    prisma.agency.findUnique({ where: { id: agencyId }, select: { kind: true, features: true, replyToEmail: true } }),
    prisma.agencyGoogleLogin.findFirst({
      where: { agencyId, status: "CONNECTED" },
      orderBy: { createdAt: "asc" },
      select: { id: true, accountEmail: true },
    }),
    prisma.agencyGoogleLogin.findFirst({ where: { agencyId }, select: { id: true } }),
    prisma.agencyConnection.findUnique({
      where: { agencyId_service: { agencyId, service: "GOOGLE_ADS" } },
      select: { status: true },
    }),
  ]);
  const loginReason = anyLogin ? "Reconnect your Google reporting login" : "Connect your Google reporting login";
  const waiting = (item: AccessItemKey, agencyReason: string): AccessTarget => ({ item, kind: "waiting", agencyReason });
  const login = (item: "GBP" | "GSC" | "GA" | "ADS"): AccessTarget =>
    connected
      ? { item, kind: "email", email: connected.accountEmail, agencyLoginId: connected.id }
      : waiting(item, loginReason);

  let ads: AccessTarget;
  if (adsRow) {
    let managerId = "";
    if (adsRow.status === "CONNECTED") {
      try {
        managerId = ((await getConnectionSecrets(agencyId, "GOOGLE_ADS")).managerCustomerId ?? "").replace(/\D/g, "");
      } catch {
        managerId = "";
      }
    }
    ads = managerId
      ? { item: "ADS", kind: "manager", managerCustomerId: managerId }
      : waiting("ADS", "Reconnect your Google Ads manager");
  } else {
    ads = login("ADS");
  }

  const replyTo = (agency?.replyToEmail ?? "").trim();
  return {
    offered: agency ? offeredFor(agency) : [],
    targets: {
      GBP: login("GBP"),
      GSC: login("GSC"),
      GA: login("GA"),
      ADS: ads,
      WORDPRESS: replyTo
        ? { item: "WORDPRESS", kind: "email", email: replyTo }
        : waiting("WORDPRESS", "Set a client reply-to email"),
    },
  };
}
