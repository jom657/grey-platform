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
  /** Clients with that account linked and working, per service. */
  ok: Record<SetupService, number>;
};

export type SetupStep = { text: string; href: string };

export type AgencySetup = AgencyHealthRow & {
  /** Accounts linked and working, of all required accounts (clients x services). */
  linked: number;
  needed: number;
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
function emailStep(a: AgencyHealthRow): SetupStep | null {
  if (a.clientEmail !== "OFF") return null;
  const href = `/admin/agencies/${a.id}`;
  // The reasons come from clientEmailStatus / pickSender (client-email-notice.ts, sender.ts).
  const reason = (a.clientEmailReason ?? "").toLowerCase();
  if (reason.includes("reply")) return { text: "Add a client reply-to email", href };
  if (reason.includes("gmail is broken")) return { text: "Reconnect the agency's Gmail", href };
  if (reason.includes("sender")) return { text: "Connect the agency's Gmail, or the platform account", href };
  if (reason.includes("notice not started")) return { text: "Open the agency page to start the 7-day client email notice", href };
  return { text: a.clientEmailReason ? `Client email: ${a.clientEmailReason}` : "Turn on client email", href };
}

/** One line on client email when it isn't a to-do: on, or starting soon. */
export function emailNote(a: AgencyHealthRow): string | null {
  if (a.clientEmail === "NOTICE") return `Client email starts ${a.noticeEndsAt ? noticeDay(a.noticeEndsAt) : "soon"}`;
  return null;
}

/**
 * One setup row per agency: accounts linked of accounts needed (counting each
 * account, so it moves as things get connected), and the next steps in words:
 * client email first (nothing reaches clients without it), then the account
 * most clients are missing. Agencies with steps left come first, fewest linked
 * first; fully set up agencies and agencies with no clients are returned apart.
 */
export function agencySetup(
  agencies: AgencyHealthRow[],
  onboarding: OnboardingRow[],
): { todo: AgencySetup[]; done: AgencySetup[]; empty: AgencySetup[] } {
  const ob = new Map(onboarding.map((o) => [o.agencyId, o]));
  const rows: AgencySetup[] = agencies.map((a) => {
    const o = ob.get(a.id);
    const clients = o?.total ?? 0;
    const missing = SETUP_SERVICES.map((s) => ({ s, n: Math.max(0, clients - (o?.ok[s] ?? 0)) }))
      .filter((m) => m.n > 0)
      .sort((x, y) => y.n - x.n || SETUP_SERVICES.indexOf(x.s) - SETUP_SERVICES.indexOf(y.s));
    const steps: SetupStep[] = [];
    const email = emailStep(a);
    if (email) steps.push(email);
    for (const m of missing) {
      const who = m.n === clients ? (clients === 1 ? "The client needs" : `All ${clients} clients need`) : `${m.n} ${m.n === 1 ? "client needs" : "clients need"}`;
      steps.push({ text: `${who} ${SERVICE_LABEL[m.s]}`, href: `/admin/agencies/${a.id}` });
    }
    const needed = clients * SETUP_SERVICES.length;
    const linked = needed - missing.reduce((t, m) => t + m.n, 0);
    return {
      ...a,
      linked,
      needed,
      problems: a.logins + a.analytics + a.automations,
      steps: steps.slice(0, MAX_STEPS),
    };
  });
  const withClients = rows.filter((r) => r.clients > 0);
  const ratio = (r: AgencySetup) => (r.needed === 0 ? 1 : r.linked / r.needed);
  return {
    todo: withClients.filter((r) => r.steps.length > 0).sort((x, y) => ratio(x) - ratio(y) || x.name.localeCompare(y.name)),
    done: withClients.filter((r) => r.steps.length === 0).sort((x, y) => x.name.localeCompare(y.name)),
    empty: rows.filter((r) => r.clients === 0),
  };
}
