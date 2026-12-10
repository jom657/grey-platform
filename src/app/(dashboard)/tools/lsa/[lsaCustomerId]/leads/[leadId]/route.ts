// Old team LSA lead page: redirects to the owning agency's portal lead page.
import { openOldLsaLink } from "@/lib/lsa/old-links";

export const dynamic = "force-dynamic";

export async function GET(req: Request, { params }: { params: Promise<{ lsaCustomerId: string; leadId: string }> }) {
  const { lsaCustomerId, leadId } = await params;
  return openOldLsaLink(req, lsaCustomerId, leadId);
}
