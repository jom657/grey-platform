// The "Get this agency ready" checklist on the team's agency page (design
// 2026-12-05-agency-page-setup). Pure: the page passes what it already loaded.
import { joinLabels, unlinkedServices, SERVICE_LABEL, type BoardRow, type ServiceKey } from "./board";

export type SetupAction = { label: string; href: string };
export type SetupItem = { text: string; action: SetupAction };
export type SetupStep = {
  key: "logins" | "link" | "report_day";
  title: string;
  done: boolean;
  /** One line under the title: what's done, or what's missing. */
  detail: string;
  /** Per-client fixes (step 2 and 3), at most MAX_ITEMS. */
  items: SetupItem[];
  /** The step's own button (step 1, or a step with no per-client items). */
  action: SetupAction | null;
};

export type SetupInput = {
  agencyId: string;
  /** The agency's reporting logins (Analytics and Search Console). */
  reportingLogins: { status: string }[];
  /** The agency's Business Profile login: its own, or the platform account standing in. */
  gbp: "connected" | "platform" | "broken" | "off";
  rows: BoardRow[];
  /** False for a read-only viewer (a team MEMBER): Accounts is a 404 for them, so step 1 has no button. Default true. */
  canWrite?: boolean;
};

const MAX_ITEMS = 3;

export function agencyBase(agencyId: string): string {
  return `/admin/agencies/${agencyId}`;
}

/** The client page, opened on one account's picker (or the report day field). */
export function clientFocusHref(agencyId: string, clientAccountId: string, focus: ServiceKey | "report-day"): string {
  return `${agencyBase(agencyId)}/clients/${clientAccountId}?focus=${focus}`;
}

export function agencySetupSteps(input: SetupInput): SetupStep[] {
  const base = agencyBase(input.agencyId);
  // The Accounts tab, scrolled to the logins list.
  const accounts = `${base}?view=accounts#connected-accounts`;

  // 1. Logins. A BROKEN reporting login counts as missing (it never falls back).
  const reporting = input.reportingLogins.some((l) => l.status === "CONNECTED");
  const reportingBroken = !reporting && input.reportingLogins.some((l) => l.status === "BROKEN");
  const gbpOk = input.gbp === "connected" || input.gbp === "platform";
  const missing: string[] = [];
  if (!reporting) missing.push(reportingBroken ? "reconnect the Analytics and Search Console login" : "the Analytics and Search Console login");
  if (!gbpOk) missing.push(input.gbp === "broken" ? "reconnect the Business Profile login" : "the Business Profile login");
  const logins: SetupStep = {
    key: "logins",
    title: "Connect the agency's Google logins",
    done: missing.length === 0,
    detail: missing.length === 0 ? "Analytics, Search Console and Business Profile are connected." : `Still needed: ${missing.join(" and ")}.`,
    items: [],
    action: missing.length === 0 || input.canWrite === false ? null : { label: "Go to accounts", href: accounts },
  };

  // 2. Link each client's accounts (Business Profile, Search Console, Analytics; Ads when used).
  const toLink = input.rows
    .map((r) => ({ r, fix: firstFix(r) }))
    .filter((x): x is { r: BoardRow; fix: { service: ServiceKey; text: string } } => x.fix !== null);
  const link: SetupStep = {
    key: "link",
    title: "Link each client's accounts",
    done: input.rows.length > 0 && toLink.length === 0,
    detail:
      input.rows.length === 0
        ? "Add your first client to start reporting."
        : toLink.length === 0
          ? `All ${input.rows.length} ${input.rows.length === 1 ? "client is" : "clients are"} linked.`
          : `${toLink.length} of ${input.rows.length} ${input.rows.length === 1 ? "client needs" : "clients need"} accounts linked.`,
    items: toLink.slice(0, MAX_ITEMS).map(({ r, fix }) => ({
      text: `${r.businessName}: ${fix.text}`,
      action: { label: `Link ${SERVICE_LABEL[fix.service]}`, href: clientFocusHref(input.agencyId, r.clientAccountId, fix.service) },
    })),
    action: input.rows.length === 0 ? { label: "Add clients", href: `${base}/add-clients` } : null,
  };

  // 3. Report day.
  const noDay = input.rows.filter((r) => !r.nextReport);
  const reportDay: SetupStep = {
    key: "report_day",
    title: "Set a report day for each client",
    done: input.rows.length > 0 && noDay.length === 0,
    detail:
      input.rows.length === 0
        ? "Monthly reports go out on this day."
        : noDay.length === 0
          ? "Every client has a report day."
          : `${noDay.length} of ${input.rows.length} ${input.rows.length === 1 ? "client has" : "clients have"} no report day. Monthly reports go out on this day.`,
    items: noDay.slice(0, MAX_ITEMS).map((r) => ({
      text: r.businessName,
      action: { label: "Set report day", href: clientFocusHref(input.agencyId, r.clientAccountId, "report-day") },
    })),
    action: null,
  };

  return [logins, link, reportDay];
}

/** What to fix first on a client: a broken login, a site to pick, then accounts to link. */
function firstFix(r: BoardRow): { service: ServiceKey; text: string } | null {
  const order: ServiceKey[] = ["GOOGLE_GBP", "GOOGLE_GSC", "GOOGLE_GA", "GOOGLE_ADS"];
  const broken = order.find((s) => r.cells[s] === "connect_login");
  if (broken) return { service: broken, text: `its ${SERVICE_LABEL[broken]} login isn't working` };
  const pick = order.find((s) => r.cells[s] === "pick_site");
  if (pick) return { service: pick, text: `pick the ${SERVICE_LABEL[pick]} site` };
  const unlinked = unlinkedServices(r);
  if (unlinked.length) return { service: unlinked[0], text: `${joinLabels(unlinked)} ${unlinked.length === 1 ? "isn't" : "aren't"} linked` };
  return null;
}
