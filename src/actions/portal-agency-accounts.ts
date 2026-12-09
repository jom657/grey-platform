"use server";

// The agency's own Connected accounts (portal Settings → Connected accounts). The agency id always
// comes from the session through requirePortalWrite() (a team MEMBER is refused), never from the
// input. The writes are the team's (src/lib/agencies/account-writes.ts). Google and Facebook
// connect through their routes with host=portal (Task 10); the LSA portal session and the
// WhatsApp mode stay with the team.
import { revalidatePath } from "next/cache";
import { requirePortalWrite } from "@/lib/portal/write-guard";
import { disconnectService, saveCallrail, saveWhatsapp, type Result } from "@/lib/agencies/account-writes";
import { AGENCY_SERVICES, type AgencyService } from "@/lib/agencies/constants";

function refresh() {
  try {
    revalidatePath("/portal/settings");
    revalidatePath("/portal", "layout");
  } catch {
    // Outside a request scope.
  }
}

export async function savePortalCallrail(apiKey: string): Promise<Result> {
  const gate = await requirePortalWrite();
  if (!gate.ok) return gate;
  const r = await saveCallrail(gate.me.agencyId, typeof apiKey === "string" ? apiKey : "");
  if (r.ok) refresh();
  return r;
}

export async function savePortalWhatsapp(token: string): Promise<Result> {
  const gate = await requirePortalWrite();
  if (!gate.ok) return gate;
  const r = await saveWhatsapp(gate.me.agencyId, typeof token === "string" ? token : "");
  if (r.ok) refresh();
  return r;
}

export async function disconnectPortalService(service: AgencyService): Promise<Result> {
  const gate = await requirePortalWrite();
  if (!gate.ok) return gate;
  if (!(AGENCY_SERVICES as readonly string[]).includes(service)) return { ok: false, error: "Unknown account" };
  // The LSA portal session is a sidecar session the team sets up: only the team removes it.
  if (service === "LSA_PORTAL" && gate.me.viewer !== "team") {
    return { ok: false, error: "Ask your account manager to change this." };
  }
  const r = await disconnectService(gate.me.agencyId, service);
  if (r.ok) refresh();
  return r;
}
