import type { PortalContext } from "@/lib/auth";
import type { TenantDb } from "@/lib/tenant/db";
import { RUN_NOW_COOLDOWN_MS } from "@/lib/map-grids/constants";
import { runAgainText } from "@/lib/map-grids/run-state";
import type { ToolKey } from "./types";

/**
 * Agency Run now limit: one run per client per tool per 24 h. Returns a refusal text, or null
 * when the run may go ahead (and logs it). Team viewers are never limited or logged.
 */
export async function takeAgencyRunNow(
  me: PortalContext,
  db: TenantDb,
  clientAccountId: string,
  tool: ToolKey,
  now: Date = new Date()
): Promise<string | null> {
  if (me.viewer !== "agency") return null;
  const recent = await db.portalRunNow.findFirst({
    where: { clientAccountId, tool, ranAt: { gt: new Date(now.getTime() - RUN_NOW_COOLDOWN_MS) } },
    orderBy: { ranAt: "desc" },
  });
  if (recent) return runAgainText(recent.ranAt);
  await db.portalRunNow.create({ data: { clientAccountId, tool, userId: me.userId, ranAt: now } });
  return null;
}
