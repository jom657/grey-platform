// A row of a team tool overview (/tools/<tool>, spec §6.5): sets the switcher scope to the agency
// and opens its portal tool page, where the team manages it like the agency does. Unknown tool → 404.
import { NextResponse } from "next/server";
import { openAgency } from "@/lib/agencies/open-agency";
import { isOverviewTool } from "@/lib/tool-pages/types";

export const dynamic = "force-dynamic";

export async function GET(req: Request, { params }: { params: Promise<{ agencyId: string; tool: string }> }) {
  const { agencyId, tool } = await params;
  if (!isOverviewTool(tool)) return new NextResponse("Not found", { status: 404 });
  return openAgency(req, agencyId, `/portal/tools/${tool}`);
}
