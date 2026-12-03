// The client guided-tour script. It walks the sidebar nav items; each "hub"
// step is INTERACTIVE — the highlighted sidebar item is clickable. Clicking it
// navigates into that section and the tour continues with that section's child
// steps. Pressing "Skip section" jumps to the next sidebar item instead.
//
// Each step targets a real element tagged `data-tour="<target>"`; absent
// targets are auto-skipped by the renderer. Project-phase steps are dropped
// entirely when the client has no primary project.

type RouteResolver = string | null | ((projectId: string) => string);
type TargetResolver = string | null | ((projectId: string) => string);

export interface TourStepDef {
  key: string;
  route: RouteResolver;
  target: TargetResolver;
  phase: "dashboard" | "project" | "plan" | "analytics" | "tasks" | "end";
  title: string;
  body: string;
  /** Hub step: the highlighted element is clickable. Clicking it navigates and
   *  the tour advances into this section's children; "Skip section" jumps to
   *  the next hub. */
  interactive?: boolean;
  /** Primary call-to-action label for a hub — the in-card button that opens the
   *  section (so the user never has to hit the live nav item). */
  cta?: string;
}

export interface ResolvedStep {
  key: string;
  route: string | null;
  target: string | null;
  title: string;
  body: string;
  interactive: boolean;
  cta: string | null;
}

const STEPS: TourStepDef[] = [
  // ── Intro ───────────────────────────────────────────────────────
  {
    key: "welcome",
    route: "/dashboard",
    target: null,
    phase: "dashboard",
    title: "Welcome to your portal 👋",
    body: "A quick tour of how to work with us here. I'll point things out in the menu — click along, or skip any section. You can replay this anytime with “Take a tour”.",
  },
  {
    key: "nav-home",
    route: "/dashboard",
    target: "nav-home",
    phase: "dashboard",
    title: "Home base",
    body: "This is Home — you're here now. It's your weekly snapshot of everything we're doing for you.",
  },
  {
    key: "snapshot",
    route: "/dashboard",
    target: "dash-snapshot",
    phase: "dashboard",
    title: "Your snapshot",
    body: "At a glance: how your projects are tracking and what's moved this week.",
  },
  {
    key: "request",
    route: "/dashboard",
    target: "dash-request",
    phase: "dashboard",
    title: "Request work",
    body: "Need something done? Submit a request here and it lands straight on our board.",
  },
  // My Tasks — a plain highlight (no CTA / no deep-dive; the page itself has
  // nothing tour-worthy, we just point out where assigned items live).
  {
    key: "nav-my-tasks",
    route: null,
    target: "nav-my-tasks",
    phase: "tasks",
    title: "My Tasks",
    body: "Anything we've assigned to you for review or input shows up here, under My Tasks.",
  },
  // ── Hub: Project ────────────────────────────────────────────────
  {
    key: "nav-project",
    route: null,
    target: (id) => `nav-project-${id}`,
    phase: "project",
    interactive: true,
    cta: "Open my project",
    title: "Your project",
    body: "This is where the real work lives — your board, details, forms and approvals all sit inside.",
  },
  {
    key: "tab-boards",
    route: (id) => `/projects/${id}`,
    target: "proj-tab-boards",
    phase: "project",
    title: "Your board",
    body: "Every piece of work in progress on your project lives here, organized by stage.",
  },
  {
    key: "tab-clientDetails",
    route: (id) => `/projects/${id}`,
    target: "proj-tab-clientDetails",
    phase: "project",
    title: "Client details",
    body: "The business info we have on file for you — you can keep it current here.",
  },
  {
    key: "tab-forms",
    route: (id) => `/projects/${id}`,
    target: "proj-tab-forms",
    phase: "project",
    title: "Forms",
    body: "View or update the onboarding answers you gave us, anytime.",
  },
  {
    key: "tab-approvals",
    route: (id) => `/projects/${id}`,
    target: "proj-tab-approvals",
    phase: "project",
    title: "Approvals",
    body: "Review and sign off on work we send you for approval.",
  },
  {
    key: "tab-activity",
    route: (id) => `/projects/${id}`,
    target: "proj-tab-activity",
    phase: "project",
    title: "Activity",
    body: "A running log of everything happening on your project.",
  },
  {
    key: "new-request",
    route: (id) => `/projects/${id}`,
    target: "proj-new-request",
    phase: "project",
    title: "Request in context",
    body: "You can also raise a request from inside a project, right here.",
  },
  {
    key: "finish-setup",
    route: (id) => `/projects/${id}`,
    target: "proj-finish-setup",
    phase: "project",
    title: "Finish setup",
    body: "Any remaining setup steps stay here until they're done.",
  },
  // ── Hub: Analytics ──────────────────────────────────────────────
  {
    key: "nav-analytics",
    route: null,
    target: "nav-analytics",
    phase: "analytics",
    interactive: true,
    cta: "Open dashboard",
    title: "Your results",
    body: "Once your marketing data is connected, your performance lives here.",
  },
  {
    key: "analytics-page",
    route: "/analytics",
    target: null,
    phase: "analytics",
    title: "Marketing dashboard",
    body: "Leads, calls, rankings and traffic — all in one place, with trends over time.",
  },
  // ── Hub: My Plan ────────────────────────────────────────────────
  {
    key: "nav-plan",
    route: null,
    target: "nav-plan",
    phase: "plan",
    interactive: true,
    cta: "Open my plan",
    title: "Your plan",
    body: "What you're subscribed to and how it's billed, all in one place.",
  },
  {
    key: "plan-services",
    route: "/plan",
    target: "plan-services",
    phase: "plan",
    title: "Your services",
    body: "Every service we're running for you is listed here.",
  },
  {
    key: "plan-billing",
    route: "/plan",
    target: "plan-billing",
    phase: "plan",
    title: "Billing status",
    body: "See what's active, paid, or pending payment at a glance.",
  },
  {
    key: "plan-add",
    route: "/plan",
    target: "plan-add-service",
    phase: "plan",
    title: "Add a service",
    body: "Want more? Add a service and we'll get the ball rolling.",
  },
  // ── End ─────────────────────────────────────────────────────────
  {
    key: "end",
    route: null,
    target: null,
    phase: "end",
    title: "You're all set 🎉",
    body: "That's the tour. Replay it anytime from “Take a tour” on your home page, or the “?” at the bottom of the menu.",
  },
];

function resolve<T extends RouteResolver | TargetResolver>(
  v: T,
  pid: string | null,
): string | null {
  if (typeof v === "function") return pid ? v(pid) : null;
  return v;
}

export function buildClientTourSteps(
  primaryProjectId: string | null,
  /** Steps that point at a hidden page (src/lib/platform/modules.ts) are dropped. */
  isHidden: (path: string) => boolean = () => false,
): ResolvedStep[] {
  return STEPS.filter(
    (s) => (s.phase !== "project" || primaryProjectId != null) && !(s.phase === "plan" && isHidden("/plan")),
  ).map((s) => ({
    key: s.key,
    route: resolve(s.route, primaryProjectId),
    target: resolve(s.target, primaryProjectId),
    title: s.title,
    body: s.body,
    interactive: !!s.interactive,
    cta: s.cta ?? null,
  }));
}
