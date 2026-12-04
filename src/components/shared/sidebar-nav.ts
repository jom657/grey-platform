import type { ComponentType } from "react";
import {
  Bot, Building, Building2, Settings, MessageSquareMore, Key, BookOpen, Zap, Workflow, ListTodo,
  KeyRound, MapPin, Images, Clapperboard, Newspaper, Wrench, HelpCircle, Globe, BarChart3, Plug,
  CreditCard, ClipboardList, Megaphone, Star, Users, HeartPulse, ListChecks, CheckSquare, FolderKanban, LayoutTemplate,
} from "lucide-react";
import { visibleAgentItems, visibleToolItems } from "@/lib/agencies/constants";

export interface NavItemDef {
  title: string;
  href: string;
  icon: ComponentType<{ className?: string }>;
  /** Optional `data-tour` hook so the client guided tour can highlight + let
   *  the user click this nav item to continue the tour inside that page. */
  dataTour?: string;
}

/**
 * The sidebar's menus, minus anything in a module that is hidden for now
 * (src/lib/platform/modules.ts). Pure so it can be tested without rendering.
 */
export function buildSidebarNav({
  userRole,
  hasClientProjects,
  enabledFeatures,
  isHidden,
  agencyView = false,
}: {
  userRole?: string;
  hasClientProjects: boolean;
  enabledFeatures: string[] | null;
  isHidden: (href: string) => boolean;
  /** The team picked an agency in the switcher (Magnet included). */
  agencyView?: boolean;
}) {
  const isAdminOrManager = userRole === "ADMIN" || userRole === "MANAGER";
  const isAdmin = userRole === "ADMIN";
  const isClient = userRole === "CLIENT";
  const isWhiteLabelView = enabledFeatures !== null;
  const shown = <T extends { href: string }>(items: T[]): T[] => items.filter((i) => !isHidden(i.href));

  // Account section — CLIENT-only billing/plan surface, its own group.
  const accountItems: NavItemDef[] = shown(
    isClient ? [{ title: "My Plan", href: "/plan", icon: CreditCard, dataTour: "nav-plan" }] : [],
  );

  // Admin/manager get the full portfolio dashboard + clients admin.
  // CLIENT users get the same `/analytics` chrome — the page resolves
  // their allowed magnet client(s) server-side and locks the filter
  // chip, so they only ever see their own data.
  const analyticsItems: NavItemDef[] = shown<NavItemDef>(isAdminOrManager
    ? [
        { title: "Analytics", href: "/analytics", icon: BarChart3 },
        { title: "Clients", href: "/analytics/clients", icon: Building2 },
        ...(isAdmin && !isWhiteLabelView
          ? [{ title: "Billing", href: "/analytics/billing", icon: CreditCard }]
          : []),
      ]
    : isClient && hasClientProjects
      ? [
          {
            title: "Analytics",
            href: "/analytics",
            icon: BarChart3,
            dataTour: "nav-analytics",
          },
        ]
      : []);

  const agentChildren: NavItemDef[] = shown(visibleAgentItems<NavItemDef>([
    { title: "Clients", href: "/agents", icon: Bot },
    { title: "Global Agents", href: "/agents/global", icon: Globe },
    { title: "Automations", href: "/automations", icon: Workflow },
    { title: "Skills", href: "/agents/skills", icon: Zap },
    { title: "Tasks", href: "/agents/tasks", icon: ListTodo },
    // AI Settings holds provider API keys — admin-only.
    ...(isAdmin
      ? [{ title: "AI Settings", href: "/agents/settings", icon: Settings }]
      : []),
    { title: "Documentation", href: "/agents/help", icon: HelpCircle },
  ], enabledFeatures));

  // Tools — LSA/GBP are admin/manager only; Content, Photos and the Vault are
  // for the whole team (Blog settings + reveal tiers are enforced server-side).
  const isTeam = isAdminOrManager || userRole === "MEMBER";
  const toolsItems: NavItemDef[] = shown(visibleToolItems<NavItemDef>([
    ...(isAdminOrManager
      ? [
          { title: "LSA Automation", href: "/tools/lsa", icon: Megaphone },
          { title: "GBP Automation", href: "/tools/gbp", icon: Star },
        ]
      : []),
    ...(isTeam
      ? [
          { title: "Content", href: "/tools/content", icon: Newspaper },
          { title: "SEO Fixes", href: "/tools/seo-fixes", icon: Wrench },
          { title: "Photos", href: "/tools/photos", icon: Images },
          { title: "Video editor", href: "/tools/video", icon: Clapperboard },
          { title: "Vault", href: "/tools/vault", icon: KeyRound },
          // House clients only (SEO Utils runs on Magnet's account).
          ...(isWhiteLabelView ? [] : [{ title: "SEO Utils", href: "/tools/seo-utils", icon: MapPin }]),
        ]
      : []),
  ], enabledFeatures));

  const settingsItems: NavItemDef[] = shown<NavItemDef>([
    { title: "Users", href: "/admin/users", icon: Users },
    { title: "Departments", href: "/admin/departments", icon: Building2 },
    { title: "Agencies", href: "/admin/agencies", icon: Building },
    { title: "Onboarding", href: "/admin/onboarding", icon: ClipboardList },
    { title: "System", href: "/admin/settings", icon: Settings },
    { title: "WhatsApp", href: "/admin/whatsapp", icon: MessageSquareMore },
    { title: "GHL Integration", href: "/admin/integrations/crm", icon: Plug },
    { title: "API Keys", href: "/admin/api-keys", icon: Key },
    { title: "API Docs", href: "/admin/api-docs", icon: BookOpen },
  ].filter((item) => isAdmin || item.href === "/admin/agencies"));

  // Agency-first menus for the team (operator console, spec 5.1). CLIENT keeps the
  // groups above untouched; the team gets primary / troubleshoot / settings, and
  // the old per-section lists come back empty for them. The same hidden-module
  // and per-agency feature filters apply to every item.
  if (!isTeam) {
    return { accountItems, analyticsItems, agentChildren, toolsItems, settingsItems, primary: [] as NavItemDef[], troubleshoot: [] as NavItemDef[], settings: [] as NavItemDef[] };
  }

  const companyItems: NavItemDef[] = [
    { title: "Health", href: "/health", icon: HeartPulse },
    { title: "Agencies", href: "/admin/agencies", icon: Building },
    { title: "Onboarding", href: "/health/onboarding", icon: ListChecks },
  ];

  // Agency view (Jom, 2026-12-05): that agency's Clients and Analytics only.
  // Tools, projects, automations and settings stay out while they're under
  // construction (sidebar only; the pages still answer).
  if (agencyView) {
    const agencyPrimary: NavItemDef[] = shown<NavItemDef>(
      isAdminOrManager
        ? [
            { title: "Clients", href: "/analytics/clients", icon: Building2 },
            { title: "Analytics", href: "/analytics", icon: BarChart3 },
          ]
        : companyItems,
    );
    return {
      accountItems, agentChildren: [] as NavItemDef[], primary: agencyPrimary, troubleshoot: [] as NavItemDef[], settings: [] as NavItemDef[],
      analyticsItems: [] as NavItemDef[], toolsItems: [] as NavItemDef[], settingsItems: [] as NavItemDef[],
    };
  }

  // All agencies: the company view. Analytics is the per-agency summary; each
  // agency's clients live in its agency view.
  const primary: NavItemDef[] = shown<NavItemDef>([
    ...companyItems,
    ...(isAdminOrManager ? [{ title: "Analytics", href: "/analytics", icon: BarChart3 }] : []),
  ]);

  // Tools in the planned order, then the other tools (hidden unless switched on),
  // then the PM links, which an agency view leaves out.
  const troubleshootTools = shown(visibleToolItems<NavItemDef>([
    { title: "Content", href: "/tools/content", icon: Newspaper },
    ...(isAdminOrManager ? [{ title: "GBP", href: "/tools/gbp", icon: Star }] : []),
    { title: "SEO Fixes", href: "/tools/seo-fixes", icon: Wrench },
    ...(isAdminOrManager ? [{ title: "LSA", href: "/tools/lsa", icon: Megaphone }] : []),
  ], enabledFeatures));
  const pmItems: NavItemDef[] = isWhiteLabelView
    ? []
    : shown<NavItemDef>([
        { title: "Projects", href: "/projects", icon: FolderKanban },
        ...(isAdminOrManager ? [{ title: "Templates", href: "/templates", icon: LayoutTemplate }] : []),
        { title: "My Tasks", href: "/my-tasks", icon: CheckSquare },
      ]);
  const otherTools = toolsItems.filter((t) => !["/tools/content", "/tools/gbp", "/tools/seo-fixes", "/tools/lsa"].includes(t.href));
  const troubleshoot: NavItemDef[] = [...troubleshootTools, ...pmItems, ...otherTools];

  const settings: NavItemDef[] = isAdmin
    ? shown<NavItemDef>([
        { title: "Users", href: "/admin/users", icon: Users },
        { title: "System", href: "/admin/settings", icon: Settings },
        { title: "WhatsApp", href: "/admin/whatsapp", icon: MessageSquareMore },
        { title: "Onboarding templates", href: "/admin/onboarding", icon: ClipboardList },
        { title: "Departments", href: "/admin/departments", icon: Building2 },
        { title: "GHL Integration", href: "/admin/integrations/crm", icon: Plug },
        { title: "API Keys", href: "/admin/api-keys", icon: Key },
        { title: "API Docs", href: "/admin/api-docs", icon: BookOpen },
        ...(!isWhiteLabelView ? [{ title: "Billing", href: "/analytics/billing", icon: CreditCard }] : []),
      ])
    : [];

  return {
    accountItems, agentChildren, primary, troubleshoot, settings,
    analyticsItems: [] as NavItemDef[], toolsItems: [] as NavItemDef[], settingsItems: [] as NavItemDef[],
  };
}
