// The team's old client page: opens the client page in the agency's portal. Old links keep working (design 2026-12-08-team-uses-agency-portal).
import { openAgency, portalPathFor } from "@/lib/agencies/open-agency";

export const dynamic = "force-dynamic";

export async function GET(req: Request, { params }: { params: Promise<{ agencyId: string; clientId: string }> }) {
  const { agencyId } = await params;
  const url = new URL(req.url);
  return openAgency(req, agencyId, portalPathFor(url.pathname, url.searchParams));
}
