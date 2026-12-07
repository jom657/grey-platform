// What the agency's work panel shows for this month or last month (UTC; ?workMonth=YYYY-MM picks
// last month, anything else is this month). A failed read gives an empty list, so the client page
// still renders. The plan ("Coming up") is current-month only.
// The portal caller passes { scrub: true }: task titles (TASK items and Coming up) go through
// sanitizeHouseName with the agency's brand, as on the portal board. The team page keeps raw titles.
import { getAgencyBrand } from "@/lib/platform/agency-brand";
import { brandForAgency } from "@/lib/platform/brand";
import { sanitizeHouseName } from "@/lib/platform/report-text";
import { readComingUpTasks, type ComingUpTask } from "./coming-up-tasks";
import { readWorkDone, type WorkDoneItem } from "./work-done";
import { getPlan, listWorkItems, workDateRange, workMonths } from "./work-items";

const PANEL_LIMIT = 500;

/** The requested panel month when it is this month or last month, else this month. */
export function pickWorkMonth(param: unknown, now = new Date()): string {
  const months = workMonths(now);
  return typeof param === "string" && (months as string[]).includes(param) ? param : months[0];
}

export async function loadWorkPanelData(
  agencyId: string,
  clientAccountId: string,
  workMonth?: unknown,
  now = new Date(),
  opts: { scrub?: boolean } = {},
) {
  const [current, previous] = workMonths(now);
  const month = pickWorkMonth(workMonth, now);
  const [done, manual, plan, upcoming, brand] = await Promise.all([
    readWorkDone(agencyId, clientAccountId, month, { now, includeHidden: true, groupReviews: false, excludeManual: true, limit: PANEL_LIMIT }).catch(() => ({ items: [] as WorkDoneItem[], more: 0 })),
    listWorkItems(agencyId, clientAccountId, month).catch(() => []),
    getPlan(agencyId, clientAccountId).catch(() => null),
    readComingUpTasks(agencyId, clientAccountId, now).catch(() => [] as ComingUpTask[]),
    // A failed brand read scrubs to the neutral platform brand rather than failing the page.
    opts.scrub ? getAgencyBrand(agencyId).catch(() => brandForAgency(null)) : null,
  ]);
  const items = brand
    ? done.items.map((it) => (it.kind === "TASK" ? { ...it, text: sanitizeHouseName(it.text, brand.name) } : it))
    : done.items;
  const coming = brand ? upcoming.map((t) => ({ ...t, title: sanitizeHouseName(t.title, brand.name) })) : upcoming;
  return { month, current, previous, dateRange: workDateRange(month, now), items, more: done.more, manual, plan, upcoming: coming };
}
