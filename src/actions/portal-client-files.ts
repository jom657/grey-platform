"use server";

// Agency portal Files card: the files the platform team's agents uploaded for a client. A read only.
// The agency always comes from the portal session; the lib reads through tenantDb(agencyId), so another
// agency's client id finds nothing.
import { portalAuth } from "@/lib/auth";
import { listClientFiles, type ClientFileView } from "@/lib/team-mcp/files";

export async function listPortalClientFiles(clientAccountId: string): Promise<ClientFileView[]> {
  const me = await portalAuth();
  if (!me) return [];
  if (typeof clientAccountId !== "string" || !clientAccountId) return [];
  return listClientFiles(me.agencyId, clientAccountId);
}
