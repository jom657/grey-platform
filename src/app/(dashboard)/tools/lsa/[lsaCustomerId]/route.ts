// Old team LSA leads page: redirects to the owning agency's portal leads page.
import { openOldLsaLink } from "@/lib/lsa/old-links";

export const dynamic = "force-dynamic";

export async function GET(req: Request, { params }: { params: Promise<{ lsaCustomerId: string }> }) {
  const { lsaCustomerId } = await params;
  return openOldLsaLink(req, lsaCustomerId);
}
