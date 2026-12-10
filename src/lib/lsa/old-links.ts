// The team's old LSA leads pages (/tools/lsa/<id>, /tools/lsa/<id>/leads/<leadId>) are gone (spec
// §6.5): old links (notifications, bookmarks) redirect to the owning agency's portal LSA pages with
// the switcher scope set. The team session is checked before the id is looked up, so a signed-out
// request learns nothing about which ids exist. An id no client owns is a 404.
import { NextResponse } from "next/server";
import { isActiveTeamUser, openAgency, toLogin } from "@/lib/agencies/open-agency";
import { lsaClientRowFor } from "./clients";

export async function openOldLsaLink(req: Request, lsaCustomerId: string, leadId?: string): Promise<Response> {
  if (!(await isActiveTeamUser())) return toLogin();
  const row = await lsaClientRowFor(lsaCustomerId);
  if (!row) return new NextResponse("Not found", { status: 404 });
  const base = `/portal/tools/lsa/${encodeURIComponent(lsaCustomerId)}`;
  return openAgency(req, row.agencyId, leadId === undefined ? base : `${base}/leads/${encodeURIComponent(leadId)}`);
}
