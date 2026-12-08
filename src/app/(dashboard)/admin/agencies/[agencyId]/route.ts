// The team's old agency page: opens the agency's portal (Clients, or Accounts / Settings by ?view=). Old links keep working (design 2026-12-08-team-uses-agency-portal).
import { openAgency, portalPathFor } from "@/lib/agencies/open-agency";

export const dynamic = "force-dynamic";

export async function GET(req: Request, { params }: { params: Promise<{ agencyId: string }> }) {
  const { agencyId } = await params;
  const url = new URL(req.url);
  return openAgency(req, agencyId, portalPathFor(url.pathname, url.searchParams));
}
