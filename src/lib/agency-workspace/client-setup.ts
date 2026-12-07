import { tenantDb } from "@/lib/tenant/db";
import { ordinal } from "@/lib/clients/report-day";
import { platformLinks, STORE_CLIENT_SELECT, toStoreClient } from "@/lib/analytics-store/read";
import { NO_LINKS, type PlatformLinks } from "@/lib/analytics/types";

export type SetupStepKey = "accounts" | "report-day" | "report-link" | "goal" | "onboarding";
export type SetupStep = { key: SetupStepKey; label: string; done: boolean };
export type ClientTab = "this-month" | "report" | "tasks" | "results" | "setup";

/** The client's setup checklist. `onboardingPct: null` means there is no form, so that step is left out. */
export function clientSetupSteps(input: {
  linkedIds: number;
  reportDay: number | null;
  links: { revokedAt: string | null; expired: boolean }[];
  goal: string | null;
  onboardingPct: number | null;
}): SetupStep[] {
  const linked = input.linkedIds > 0;
  const day = input.reportDay != null;
  const link = input.links.some((l) => !l.revokedAt && !l.expired);
  const goal = !!input.goal && input.goal.trim() !== "";
  const steps: SetupStep[] = [
    { key: "accounts", label: linked ? "Accounts linked" : "Link accounts", done: linked },
    { key: "report-day", label: day ? `Report day: the ${ordinal(input.reportDay as number)}` : "Set the report day", done: day },
    { key: "report-link", label: link ? "Report link sent" : "Create a report link", done: link },
    { key: "goal", label: goal ? "Goal written" : "Write the goal", done: goal },
  ];
  if (input.onboardingPct !== null) {
    const done = input.onboardingPct >= 100;
    steps.push({ key: "onboarding", label: done ? "Onboarding form done" : "Finish the onboarding form", done });
  }
  return steps;
}

/** A valid tab in `tabs` wins; otherwise Setup while any step is open, else This month. */
export function pickClientTab(raw: unknown, steps: SetupStep[], tabs: ClientTab[]): ClientTab {
  if (typeof raw === "string" && (tabs as string[]).includes(raw)) return raw as ClientTab;
  return steps.some((s) => !s.done) ? "setup" : "this-month";
}

/**
 * A linked id is one that is active and not released (removal sets active:false,
 * release sets releasedAt; the board's "linked" cells use the same rule), for a
 * source the accounts card shows (HighLevel and CallRail aren't on it, so they
 * don't tick "Accounts linked" while the card says nothing is linked).
 */
export const ACCOUNT_SERVICES = ["GOOGLE_GSC", "GOOGLE_GA", "GOOGLE_ADS", "GOOGLE_GBP", "FACEBOOK_ADS"] as const;
export const LINKED_ID_WHERE = { active: true, releasedAt: null, service: { in: [...ACCOUNT_SERVICES] } };
const isLinkedId = (i: { service: string; active: boolean; releasedAt: Date | null }) =>
  i.active && !i.releasedAt && (ACCOUNT_SERVICES as readonly string[]).includes(i.service);

/** How many data-source ids are linked to the client, through the tenant client. */
export async function countLinkedIds(agencyId: string, clientAccountId: string): Promise<number> {
  return tenantDb(agencyId).clientDataSourceId.count({ where: { ...LINKED_ID_WHERE, dataSource: { clientAccountId } } });
}

export type ClientLinkedAccounts = {
  /** Linked ids (active, unreleased), the checklist's "Accounts linked" count. */
  count: number;
  /** Which sources those ids link, for the Setup tab's accounts card. */
  links: PlatformLinks;
};

/**
 * The client's linked accounts from the platform database alone (no analytics
 * store, so it works when the agency's analytics is off). Same predicate as
 * countLinkedIds, so the checklist and the accounts card agree.
 */
export async function loadClientLinkedAccounts(agencyId: string, clientAccountId: string): Promise<ClientLinkedAccounts> {
  const row = await tenantDb(agencyId).clientAccount.findFirst({ where: { id: clientAccountId }, select: STORE_CLIENT_SELECT });
  if (!row) return { count: 0, links: NO_LINKS };
  const count = row.dataSources.reduce(
    (n, d) => n + d.ids.filter(isLinkedId).length,
    0,
  );
  // toStoreClient keeps only active, unreleased ids; the agency key isn't used for links.
  return { count, links: platformLinks(toStoreClient(row, 0)) };
}
