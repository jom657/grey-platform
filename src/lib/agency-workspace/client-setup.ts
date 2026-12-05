import { tenantDb } from "@/lib/tenant/db";

export type SetupStepKey = "accounts" | "report-day" | "report-link" | "goal" | "onboarding";
export type SetupStep = { key: SetupStepKey; label: string; done: boolean };
export type ClientTab = "this-month" | "results" | "setup";

function ordinal(n: number): string {
  const s = n % 100 >= 11 && n % 100 <= 13 ? "th" : (["th", "st", "nd", "rd"][n % 10] ?? "th");
  return `${n}${s}`;
}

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

/** How many data-source ids are linked to the client, through the tenant client. */
export async function countLinkedIds(agencyId: string, clientAccountId: string): Promise<number> {
  return tenantDb(agencyId).clientDataSourceId.count({ where: { dataSource: { clientAccountId } } });
}
