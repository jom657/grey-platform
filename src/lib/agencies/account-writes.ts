// The writes behind an agency's connected accounts, shared by the team actions
// (src/actions/agencies.ts) and the agency's own portal actions
// (src/actions/portal-agency-accounts.ts), so there is one copy of the rules.
// Authorization is the caller's job; the agency id is never read here from user
// input. Callers revalidate their own pages.
import prisma from "@/lib/prisma";
import { saveConnection } from "@/lib/agencies/connections";
import { whatsappModeFor } from "@/lib/whatsapp/group-policy";
import { clearAgencyGoogleCache } from "@/lib/agencies/google";
import { agencyFixSelectors, reconcileAfterFix } from "@/lib/platform-health/after-fix";
import { pullAgencyGbpIds } from "@/lib/clients/sync-magnet";
import { listAccounts } from "@/lib/callrail/client";
import { checkWhapiToken } from "@/lib/whatsapp/provider/whapi";
import type { AgencyService } from "@/lib/agencies/constants";

export type Result = { ok: true } | { ok: false; error: string };

/** Every agency connects its own logins (Magnet included, Task B0); only a missing agency is refused. */
export async function refuseMissing(agencyId: string): Promise<Result | null> {
  const agency = await prisma.agency.findUnique({ where: { id: agencyId }, select: { id: true } });
  return agency ? null : { ok: false, error: "Agency not found" };
}

export async function saveWhatsapp(agencyId: string, token: string): Promise<Result> {
  const refused = await refuseMissing(agencyId);
  if (refused) return refused;
  const trimmed = (token ?? "").trim();
  if (trimmed.length < 20) {
    return { ok: false, error: "Token looks too short. Check the value from Whapi." };
  }
  const check = await checkWhapiToken(trimmed);
  if (!check.ok) return { ok: false, error: "Whapi rejected this token" };
  // Replacing the token keeps the number's mode; a new number starts READ_ONLY.
  const mode = await whatsappModeFor(agencyId);
  await saveConnection(agencyId, "WHATSAPP", { token: trimmed, mode }, check.phone);
  return { ok: true };
}

export async function saveCallrail(agencyId: string, apiKey: string): Promise<Result> {
  const refused = await refuseMissing(agencyId);
  if (refused) return refused;
  const trimmed = (apiKey ?? "").trim();
  if (!trimmed) return { ok: false, error: "API key is required" };
  let label: string;
  try {
    label = (await listAccounts(trimmed)).map((a) => a.name).join(", ");
  } catch {
    return { ok: false, error: "CallRail rejected this API key" };
  }
  await saveConnection(agencyId, "CALLRAIL", { apiKey: trimmed }, label);
  return { ok: true };
}

export async function disconnectService(agencyId: string, service: AgencyService): Promise<Result> {
  await prisma.agencyConnection.deleteMany({ where: { agencyId, service } });
  clearAgencyGoogleCache();
  if (service === "GOOGLE_GBP") await pullAgencyGbpIds(agencyId).catch(() => {});
  // A removed login takes its problem with it (and may turn client email off).
  await reconcileAfterFix(agencyFixSelectors(agencyId));
  return { ok: true };
}
