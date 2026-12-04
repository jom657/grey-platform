"use server";

// Agency workspace actions. startReportingLogin begins connecting an extra
// Google reporting login: the agency's own staff (portal, never a preview) or
// the team's admins and managers. The callback re-checks who is signed in.
import { requireAdminOrManager } from "@/lib/agents/auth";
import { buildReportingLoginAuthUrl, signReportingLoginState } from "@/lib/agencies/google-oauth";
import { requirePortalWrite } from "@/lib/portal/write-guard";

export async function startReportingLogin(agencyId: string): Promise<{ url: string }> {
  const portal = await requirePortalWrite();
  let userId: string;
  let host: "portal" | "admin";
  if (portal.ok) {
    if (portal.me.agencyId !== agencyId) throw new Error("Forbidden");
    userId = portal.me.userId;
    host = "portal";
  } else if (portal.error === "Preview is read-only") {
    throw new Error("Preview is read-only");
  } else {
    // No portal session: only the team may start it. requireAdminOrManager throws for anyone else.
    try {
      userId = (await requireAdminOrManager()).userId;
    } catch {
      throw new Error("Forbidden");
    }
    host = "admin";
  }
  return { url: buildReportingLoginAuthUrl(signReportingLoginState({ agencyId, userId, host })) };
}
