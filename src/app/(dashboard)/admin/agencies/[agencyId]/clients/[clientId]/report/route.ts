// The team's old "See what the client sees" page: opens the portal's report preview. Old links keep working (design 2026-12-08-team-uses-agency-portal).
import { openAgency, portalPathFor } from "@/lib/agencies/open-agency";

export const dynamic = "force-dynamic";

export async function GET(req: Request, { params }: { params: Promise<{ agencyId: string; clientId: string }> }) {
  const { agencyId } = await params;
  const url = new URL(req.url);
  return openAgency(req, agencyId, portalPathFor(url.pathname, url.searchParams));
}
