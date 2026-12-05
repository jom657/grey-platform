// What the agency's "This month's work" panel shows for the current month (UTC). A failed read
// gives an empty list, so the client page still renders.
import { readWorkDone, type WorkDoneItem } from "./work-done";
import { getPlan, listWorkItems } from "./work-items";

const PANEL_LIMIT = 500;

export async function loadWorkPanelData(agencyId: string, clientAccountId: string, now = new Date()) {
  const month = now.toISOString().slice(0, 7);
  const [done, manual, plan] = await Promise.all([
    readWorkDone(agencyId, clientAccountId, month, { now, includeHidden: true, groupReviews: false, excludeManual: true, limit: PANEL_LIMIT }).catch(() => ({ items: [] as WorkDoneItem[], more: 0 })),
    listWorkItems(agencyId, clientAccountId, month).catch(() => []),
    getPlan(agencyId, clientAccountId).catch(() => null),
  ]);
  return { month, items: done.items, more: done.more, manual, plan };
}
