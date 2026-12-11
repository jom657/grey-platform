// Shapes the Health page's data for display (redesign 2026-12-09: "Broken" and
// "Setup to finish"). Pure: problem categories for the filter chips, problems
// regrouped per agency with what to do about each, and the per-agency setup
// rows with their next steps.
import type { AgencyHealthRow, NeedsAttentionGroup } from "./read";

export type HealthCategory = "logins" | "analytics" | "automations";
export const CATEGORIES: { key: HealthCategory; label: string; tag: string }[] = [
  { key: "logins", label: "Logins", tag: "Login" },
  { key: "analytics", label: "Analytics", tag: "Analytics" },
  { key: "automations", label: "Automations", tag: "Automation" },
];

const CATEGORY_OF: Record<string, HealthCategory> = {
  GREY_NOT_CONNECTED: "logins",
  LOGIN_BROKEN: "logins",
  ANALYTICS_FAILING: "analytics",
  ANALYTICS_STALE: "analytics",
  AUTOMATION_FAILED: "automations",
};

/** A problem kind's category; unknown kinds count as logins (the most urgent bucket) so they're never hidden. */
export function categoryOf(kind: string): HealthCategory {
  return CATEGORY_OF[kind] ?? "logins";
}

export function parseCategory(v: string | undefined): HealthCategory | null {
  return CATEGORIES.some((c) => c.key === v) ? (v as HealthCategory) : null;
}

const groupSize = (g: NeedsAttentionGroup) => g.items.length + g.more;

/** Open problems per category (shown rows plus the capped "more"). */
export function categoryCounts(groups: NeedsAttentionGroup[]): Record<HealthCategory, number> {
  const out: Record<HealthCategory, number> = { logins: 0, analytics: 0, automations: 0 };
  for (const g of groups) out[categoryOf(g.kind)] += groupSize(g);
  return out;
}

/** What to do about one problem: a plain instruction, and the label of the button that goes there. */
export type NextStep = { todo: string; action: string };

/**
 * What to do about a problem, from its kind and subject key (collect.ts). The
 * button goes to the problem's own fix link; this only says what to do there.
 */
export function nextStep(kind: string, subjectKey: string): NextStep {
  if (kind === "GREY_NOT_CONNECTED" || subjectKey.startsWith("login:PlatformConnection:")) {
    return {
      todo: "Connect the platform Google account again. Agencies without their own login run on it.",
      action: "Reconnect",
    };
  }
  if (subjectKey.startsWith("login:AgencyConnection:")) {
    return { todo: "Sign in to this login again on the agency's Connected accounts.", action: "Reconnect" };
  }
  if (subjectKey.startsWith("login:ClientConnection:")) {
    return {
      todo: "Sign in to the client's own login again, or switch the client back to the agency's login.",
      action: "Open client",
    };
  }
  if (subjectKey.startsWith("login:Agency:")) {
    return { todo: "Turn Analytics on for this agency in Plan & features, or unlink these sources.", action: "Open agency" };
  }
  if (subjectKey.startsWith("login:ClientAccount:")) {
    return {
      todo: "The login can't see this account. Give it access in Google, or link an account it can see.",
      action: "Open client",
    };
  }
  if (subjectKey === "stale:fetch-off") {
    return { todo: "Analytics fetching is off on the server. Turn on ANALYTICS_FETCH in Railway to load new data.", action: "" };
  }
  if (subjectKey === "analytics:store") {
    return { todo: "The analytics database can't be read. Check the server's analytics database login.", action: "" };
  }
  if (kind === "ANALYTICS_FAILING") {
    return {
      todo: "Check the error. If the login lost access, reconnect it or relink the account; otherwise it retries tonight.",
      action: "Open client",
    };
  }
  if (kind === "ANALYTICS_STALE") {
    return {
      todo: "Data stopped updating. Usually a login or access change: check the client's linked accounts.",
      action: "Open client",
    };
  }
  if (subjectKey.startsWith("publish:blog:")) {
    return { todo: "Check the site's WordPress login, then publish the post again.", action: "Open post" };
  }
  if (subjectKey.startsWith("publish:social:")) {
    return { todo: "Check the social account's login, then post it again.", action: "Open post" };
  }
  if (subjectKey.startsWith("seofix:")) {
    return { todo: "The fix isn't on the live page. Check the site, then redo or reopen the fix.", action: "Open fix" };
  }
  if (kind === "AUTOMATION_FAILED") {
    return { todo: "Open the automation to read the error, fix the cause, then run it again.", action: "Open run" };
  }
  return { todo: "Open it to see what's wrong.", action: "Open" };
}

/**
 * Where the button goes. An agency's own broken login opens straight on its
 * Connected accounts (the agency page forwards there); everything else keeps the
 * problem's fix link, already limited to what the viewer's role can open.
 */
export function fixTarget(subjectKey: string, fixHref: string | null): string | null {
  if (fixHref && subjectKey.startsWith("login:AgencyConnection:") && /^\/admin\/agencies\/[^/?#]+$/.test(fixHref)) {
    return `${fixHref}?view=accounts#connected-accounts`;
  }
  return fixHref;
}

export type ProblemRow = NeedsAttentionGroup["items"][number] & {
  kind: string;
  category: HealthCategory;
  next: NextStep;
  href: string | null;
};
export type AgencyProblems = { agencyId: string | null; agencyName: string; rows: ProblemRow[]; more: number };

/**
 * The (agency, kind) groups regrouped per agency, keeping the reader's order
 * (platform-level first, then agencies by name, kinds by urgency). With a
 * category, only that category's problems.
 */
export function problemsByAgency(groups: NeedsAttentionGroup[], category: HealthCategory | null = null): AgencyProblems[] {
  const out: AgencyProblems[] = [];
  const byKey = new Map<string, AgencyProblems>();
  for (const g of groups) {
    const cat = categoryOf(g.kind);
    if (category && cat !== category) continue;
    const key = `${g.agencyId ?? "-"}|${g.agencyName}`;
    let a = byKey.get(key);
    if (!a) {
      a = { agencyId: g.agencyId, agencyName: g.agencyName, rows: [], more: 0 };
      byKey.set(key, a);
      out.push(a);
    }
    a.rows.push(
      ...g.items.map((i) => ({
        ...i,
        kind: g.kind,
        category: cat,
        next: nextStep(g.kind, i.subjectKey),
        href: fixTarget(i.subjectKey, i.fixHref),
      })),
    );
    a.more += g.more;
  }
  return out;
}

// ── Setup to finish ──────────────────────────────────────────────────────────
// Redesign 2026-12-11 (Jom): per agency, its own five setup steps (own logins
// only; the platform account doesn't count) and its clients as nothing / some /
// all five linked, with how many have nothing linked. Details (agency steps +
// a capped client grid) load on demand.

/** The client accounts every active client needs (the onboarding matrix's required columns). */
export const SETUP_SERVICES = ["GOOGLE_GBP", "GOOGLE_GSC", "GOOGLE_GA", "WEBSITE", "DRIVE"] as const;
export type SetupService = (typeof SETUP_SERVICES)[number];
const SERVICE_LABEL: Record<SetupService, string> = {
  GOOGLE_GBP: "Business Profile",
  GOOGLE_GSC: "Search Console",
  GOOGLE_GA: "Google Analytics",
  WEBSITE: "a website",
  DRIVE: "a Drive folder",
};

/** Per agency: active clients, and how many have each required account linked and working. */
export type OnboardingRow = {
  agencyId: string;
  agencyName: string;
  complete: number;
  total: number;
  /** Clients with none of the required accounts linked and working. */
  none: number;
  /** Clients with that account linked and working, per service. */
  ok: Record<SetupService, number>;
};

// ── The agency's own setup steps ──

export const AGENCY_STEP_KEYS = ["gbp", "reporting", "email", "drive", "owner"] as const;
export type AgencyStepKey = (typeof AGENCY_STEP_KEYS)[number];
/** OWN: its own login, connected and working (owner: invited). PLATFORM: runs on the grey account. */
export type AgencyStepState = "OWN" | "PLATFORM" | "BROKEN" | "NO_REPLY_TO" | "NOT_YET";
export type AgencyStep = { key: AgencyStepKey; label: string; state: AgencyStepState; done: boolean };
/** An agency's own login for a step: none, working, or broken (BROKEN, reconnect needed, or an open problem). */
export type OwnLogin = "OK" | "BROKEN" | null;

export const AGENCY_STEP_LABEL: Record<AgencyStepKey, string> = {
  gbp: "Business Profile login",
  reporting: "Analytics and Search Console login",
  email: "Client email",
  drive: "Drive",
  owner: "Owner invited",
};

/** The chip text for a step's state. */
export function agencyStepChip(step: Pick<AgencyStep, "key" | "state">): string {
  if (step.key === "owner") return step.state === "OWN" ? "Invited" : "Not yet";
  return { OWN: "Own login", PLATFORM: "Platform account", BROKEN: "Broken", NO_REPLY_TO: "No reply-to", NOT_YET: "Not yet" }[step.state];
}

/**
 * The five steps from what the agency has. A login step is done only on the
 * agency's own working login; with none it runs on the platform account when
 * that is up (not done), else "Not yet". A broken own login is broken (it never
 * drops to the platform account). Client email also needs a reply-to.
 */
export function agencyStepState(input: {
  gbp: OwnLogin;
  reporting: OwnLogin;
  gmail: OwnLogin;
  drive: OwnLogin;
  replyTo: boolean;
  owner: boolean;
  greyOk: boolean;
}): AgencyStep[] {
  const login = (own: OwnLogin): AgencyStepState => (own === "OK" ? "OWN" : own === "BROKEN" ? "BROKEN" : input.greyOk ? "PLATFORM" : "NOT_YET");
  const email = login(input.gmail);
  const states: Record<AgencyStepKey, AgencyStepState> = {
    gbp: login(input.gbp),
    reporting: login(input.reporting),
    email: email === "OWN" && !input.replyTo ? "NO_REPLY_TO" : email,
    drive: login(input.drive),
    owner: input.owner ? "OWN" : "NOT_YET",
  };
  return AGENCY_STEP_KEYS.map((key) => ({ key, label: AGENCY_STEP_LABEL[key], state: states[key], done: states[key] === "OWN" }));
}

/** What to do about an unfinished agency step, in words. */
export function agencyStepNext(step: AgencyStep): string {
  const broken = step.state === "BROKEN";
  switch (step.key) {
    case "gbp":
      return broken ? "Reconnect the agency's Business Profile login" : "Connect the agency's own Business Profile login";
    case "reporting":
      return broken ? "Reconnect the agency's Analytics and Search Console login" : "Connect the agency's own Analytics and Search Console login";
    case "email":
      if (step.state === "NO_REPLY_TO") return "Add a client reply-to email";
      return broken ? "Reconnect the agency's Gmail" : "Connect the agency's own Gmail";
    case "drive":
      return broken ? "Reconnect the agency's Drive" : "Connect the agency's own Drive";
    case "owner":
      return "Invite the agency's owner";
  }
}

// ── Clients ──

/** Clients by how much is linked: none of the five, some, or all five. */
export type ClientMix = { none: number; some: number; all: number };

export function clientMix(o: Pick<OnboardingRow, "total" | "none" | "complete"> | undefined): ClientMix {
  if (!o) return { none: 0, some: 0, all: 0 };
  const none = Math.min(o.none, o.total);
  const all = Math.min(o.complete, o.total - none);
  return { none, some: o.total - none - all, all };
}

/** The line under the client squares: red when some have nothing linked, muted otherwise. */
export function unlinkedText(unlinked: number, clients: number): { text: string; bad: boolean } {
  if (clients === 0) return { text: "No clients yet", bad: false };
  if (unlinked === 0) {
    if (clients === 1) return { text: "The client has something linked", bad: false };
    if (clients === 2) return { text: "Both have something linked", bad: false };
    return { text: `All ${clients} have something linked`, bad: false };
  }
  if (unlinked >= clients) {
    if (clients === 1) return { text: "The client has nothing linked", bad: true };
    if (clients === 2) return { text: "Both have nothing linked", bad: true };
    return { text: `None of the ${clients} have anything linked`, bad: true };
  }
  return { text: `${unlinked} of ${clients} ${unlinked === 1 ? "has" : "have"} nothing linked`, bad: true };
}

/** Past this many clients the squares turn into one stacked bar. */
export const MAX_SQUARES = 40;

// ── Rows ──

export type SetupStep = { text: string; href: string };

export type AgencySetup = AgencyHealthRow & {
  /** Accounts linked and working, of all required accounts (clients x services); used to sort. */
  linked: number;
  needed: number;
  /** Clients with nothing linked yet. */
  unlinked: number;
  mix: ClientMix;
  /** The agency's own five steps, and how many are done. */
  agencySteps: AgencyStep[];
  agencyDone: number;
  /** Open problems (logins, analytics, automations) for the agency. */
  problems: number;
  /** What's left, most useful first; empty when the agency is fully set up. */
  steps: SetupStep[];
};

const MAX_STEPS = 3;

function noticeDay(d: Date): string {
  return d.toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
}

/** The client email step, in words, from the agency's client email state. */
function emailStep(a: AgencyHealthRow): (SetupStep & { notice: boolean }) | null {
  if (a.clientEmail !== "OFF") return null;
  const href = `/admin/agencies/${a.id}`;
  // The reasons come from clientEmailStatus / pickSender (client-email-notice.ts, sender.ts).
  const reason = (a.clientEmailReason ?? "").toLowerCase();
  if (reason.includes("reply")) return { text: "Add a client reply-to email", href, notice: false };
  if (reason.includes("gmail is broken")) return { text: "Reconnect the agency's Gmail", href, notice: false };
  if (reason.includes("sender")) return { text: "Connect the agency's Gmail, or the platform account", href, notice: false };
  if (reason.includes("notice not started")) return { text: "Open the agency page to start the 7-day client email notice", href, notice: true };
  return { text: a.clientEmailReason ? `Client email: ${a.clientEmailReason}` : "Turn on client email", href, notice: false };
}

/** One line on client email when it isn't a to-do: on, or starting soon. */
export function emailNote(a: AgencyHealthRow): string | null {
  if (a.clientEmail === "NOTICE") return `Client email starts ${a.noticeEndsAt ? noticeDay(a.noticeEndsAt) : "soon"}`;
  return null;
}

/** Where an agency step is fixed: its Connected accounts, or the agency page for the owner. */
function agencyStepHref(agencyId: string, key: AgencyStepKey): string {
  return key === "owner" ? `/admin/agencies/${agencyId}` : `/admin/agencies/${agencyId}?view=accounts#connected-accounts`;
}

/**
 * One setup row per agency. Next steps, at most three: the agency's own steps
 * first (broken ones first), then client email (skipped when the agency's own
 * email step already says it, except the notice), then the account most
 * clients are missing. Agencies with something left come first, least set up
 * first; fully set up agencies and agencies with no clients are returned apart.
 * `agencySteps` comes from `agencySetupSteps` (agency-steps.ts); an agency
 * missing from it has no agency steps.
 */
export function agencySetup(
  agencies: AgencyHealthRow[],
  onboarding: OnboardingRow[],
  agencySteps: Map<string, AgencyStep[]> = new Map(),
): { todo: AgencySetup[]; done: AgencySetup[]; empty: AgencySetup[] } {
  const ob = new Map(onboarding.map((o) => [o.agencyId, o]));
  const rows: AgencySetup[] = agencies.map((a) => {
    const o = ob.get(a.id);
    const clients = o?.total ?? 0;
    const own = agencySteps.get(a.id) ?? [];
    const missing = SETUP_SERVICES.map((s) => ({ s, n: Math.max(0, clients - (o?.ok[s] ?? 0)) }))
      .filter((m) => m.n > 0)
      .sort((x, y) => y.n - x.n || SETUP_SERVICES.indexOf(x.s) - SETUP_SERVICES.indexOf(y.s));

    const steps: SetupStep[] = [];
    const add = (s: SetupStep) => {
      if (!steps.some((x) => x.text === s.text)) steps.push(s);
    };
    const open = own.filter((s) => !s.done).sort((x, y) => Number(y.state === "BROKEN") - Number(x.state === "BROKEN"));
    for (const s of open) add({ text: agencyStepNext(s), href: agencyStepHref(a.id, s.key) });
    const email = emailStep(a);
    const ownEmailOpen = open.some((s) => s.key === "email");
    if (email && (email.notice || !ownEmailOpen)) add({ text: email.text, href: email.href });
    for (const m of missing) {
      const who = m.n === clients ? (clients === 1 ? "The client needs" : `All ${clients} clients need`) : `${m.n} ${m.n === 1 ? "client needs" : "clients need"}`;
      add({ text: `${who} ${SERVICE_LABEL[m.s]}`, href: `/admin/agencies/${a.id}` });
    }

    const needed = clients * SETUP_SERVICES.length;
    const linked = needed - missing.reduce((t, m) => t + m.n, 0);
    return {
      ...a,
      linked,
      needed,
      unlinked: o?.none ?? 0,
      mix: clientMix(o),
      agencySteps: own,
      agencyDone: own.filter((s) => s.done).length,
      problems: a.logins + a.analytics + a.automations,
      steps: steps.slice(0, MAX_STEPS),
    };
  });
  const withClients = rows.filter((r) => r.clients > 0);
  // Least set up first: the agency's own steps and its clients' accounts weigh the same.
  const score = (r: AgencySetup) =>
    ((r.agencySteps.length ? r.agencyDone / r.agencySteps.length : 1) + (r.needed === 0 ? 1 : r.linked / r.needed)) / 2;
  return {
    todo: withClients.filter((r) => r.steps.length > 0).sort((x, y) => score(x) - score(y) || x.name.localeCompare(y.name)),
    done: withClients.filter((r) => r.steps.length === 0).sort((x, y) => x.name.localeCompare(y.name)),
    empty: rows.filter((r) => r.clients === 0),
  };
}

// ── Details (expanded row) ──

/** The matrix cell states (onboarding.ts CellState), repeated here so this file stays free of server imports. */
export type SetupCellState = "CONNECTED" | "MISSING" | "BROKEN" | "NOT_USED" | "NOT_APPLICABLE";
export type SetupGridColumn = SetupService | "GOOGLE_ADS" | "LSA";
type MatrixClient = { id: string; name: string; cells: Record<SetupGridColumn, SetupCellState>; complete: boolean };

export type SetupDetails = {
  agencyId: string;
  /** Columns to show: the five required, plus Ads / LSA when any client uses them. */
  columns: SetupGridColumn[];
  /** At most MAX_DETAIL_CLIENTS: nothing linked first, then most missing, then by name. */
  clients: Array<{ id: string; name: string; cells: Partial<Record<SetupGridColumn, SetupCellState>> }>;
  /** Clients not shown. */
  more: number;
  total: number;
};

export const MAX_DETAIL_CLIENTS = 10;

/** One agency's client grid from its onboarding matrix row, sorted and capped. */
export function setupDetails(agency: { agencyId: string; clients: MatrixClient[] }): SetupDetails {
  const linkedCount = (c: MatrixClient) => SETUP_SERVICES.filter((s) => c.cells[s] === "CONNECTED").length;
  // "Uses" = at least one client has it linked (or linked and broken).
  const uses = (col: "GOOGLE_ADS" | "LSA") => agency.clients.some((c) => c.cells[col] === "CONNECTED" || c.cells[col] === "BROKEN");
  const columns: SetupGridColumn[] = [...SETUP_SERVICES, ...(["GOOGLE_ADS", "LSA"] as const).filter(uses)];
  const sorted = agency.clients
    .map((c) => ({ c, n: linkedCount(c) }))
    .sort((x, y) => x.n - y.n || x.c.name.localeCompare(y.c.name));
  const shown = sorted.slice(0, MAX_DETAIL_CLIENTS);
  return {
    agencyId: agency.agencyId,
    columns,
    clients: shown.map(({ c }) => ({ id: c.id, name: c.name, cells: Object.fromEntries(columns.map((k) => [k, c.cells[k]])) })),
    more: agency.clients.length - shown.length,
    total: agency.clients.length,
  };
}
