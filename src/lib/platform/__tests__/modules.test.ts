import {
  PLATFORM_MODULES,
  enabledModuleKeys,
  hiddenModuleDecision,
  isModuleEnabled,
  isPathHidden,
  moduleForPath,
} from "@/lib/platform/modules";
import { buildSidebarNav } from "@/components/shared/sidebar-nav";

const HIDDEN_PATHS = [
  "/analytics/billing",
  "/analytics/billing?client=1",
  "/plan",
  "/agents",
  "/agents/global",
  "/agents/skills",
  "/agents/tasks",
  "/agents/settings",
  "/agents/help",
  "/agents/clients/abc/agents/x",
  "/tools/photos",
  "/tools/video",
  "/tools/video/p1",
  "/tools/vault",
  "/tools/seo-utils",
  "/admin/departments",
  "/admin/integrations/crm",
  "/admin/api-keys",
  "/websites",
  "/websites/b1",
  "/api/websites/builds/b1/events",
];
const KEPT_PATHS = [
  "/automations",
  "/tools/lsa",
  "/tools/gbp",
  "/tools/content",
  "/tools/seo-fixes",
  "/admin/users",
  "/admin/agencies",
  "/admin/onboarding",
  "/admin/settings",
  "/admin/api-docs",
  "/admin/whatsapp",
  "/analytics",
  "/analytics/clients",
  "/dashboard",
  "/planning",
  "/agentsx",
  "/api/video/runs/1/events",
];

describe("module registry and env override", () => {
  it("hides every module by default", () => {
    expect(enabledModuleKeys({})).toEqual([]);
    expect(PLATFORM_MODULES.every((m) => !isModuleEnabled(m.key, enabledModuleKeys({})))).toBe(true);
  });

  it("switches modules back on from PLATFORM_ENABLED_MODULES, ignoring unknown keys and case", () => {
    const enabled = enabledModuleKeys({ PLATFORM_ENABLED_MODULES: " Billing, agents ,nope," });
    expect(enabled).toEqual(["billing", "agents"]);
    expect(isModuleEnabled("billing", enabled)).toBe(true);
    expect(isModuleEnabled("vault", enabled)).toBe(false);
  });

  it("module keys are unique and every nav entry sits under its own prefixes", () => {
    expect(new Set(PLATFORM_MODULES.map((m) => m.key)).size).toBe(PLATFORM_MODULES.length);
    for (const m of PLATFORM_MODULES) for (const href of m.nav) expect(moduleForPath(href)?.key).toBe(m.key);
  });

  it("moduleForPath matches whole path segments only", () => {
    expect(moduleForPath("/plan")?.key).toBe("billing");
    expect(moduleForPath("/planning")).toBeNull();
    expect(moduleForPath("/agentsx")).toBeNull();
    expect(moduleForPath("/automations")).toBeNull();
  });
});

describe("hiddenModuleDecision (what the proxy does)", () => {
  it.each(HIDDEN_PATHS)("404s %s", (p) => expect(hiddenModuleDecision(p, [])).toBe("notfound"));
  it.each(KEPT_PATHS)("passes %s", (p) => expect(hiddenModuleDecision(p, [])).toBe("pass"));

  it("passes a path again once its module is enabled", () => {
    expect(hiddenModuleDecision("/plan", ["billing"])).toBe("pass");
    expect(hiddenModuleDecision("/agents/skills", ["agents"])).toBe("pass");
    expect(hiddenModuleDecision("/tools/vault", ["billing"])).toBe("notfound");
  });

  it.each(["/websites", "/websites/b1", "/api/websites/builds/b1/events"])(
    "passes %s with PLATFORM_ENABLED_MODULES=websites",
    (p) => expect(hiddenModuleDecision(p, enabledModuleKeys({ PLATFORM_ENABLED_MODULES: "websites" }))).toBe("pass"),
  );
});

describe("sidebar menus", () => {
  const hrefsOf = (nav: ReturnType<typeof buildSidebarNav>) =>
    Object.values(nav).flat().map((i) => i.href);
  const build = (role: string, enabled: string[], extra: { features?: string[] | null; clientProjects?: boolean } = {}) =>
    buildSidebarNav({
      userRole: role,
      hasClientProjects: extra.clientProjects ?? true,
      enabledFeatures: extra.features ?? null,
      isHidden: (h) => isPathHidden(h, enabled),
    });

  it("an ADMIN sees none of the hidden entries and keeps the rest", () => {
    const hrefs = hrefsOf(build("ADMIN", []));
    for (const p of HIDDEN_PATHS.filter((p) => !p.includes("?"))) {
      if (PLATFORM_MODULES.some((m) => m.nav.includes(p))) expect(hrefs).not.toContain(p);
    }
    for (const kept of ["/automations", "/tools/lsa", "/tools/gbp", "/tools/content", "/tools/seo-fixes",
      "/admin/users", "/admin/agencies", "/admin/onboarding", "/admin/settings", "/admin/whatsapp", "/analytics"]) {
      expect(hrefs).toContain(kept);
    }
  });

  it("only Automations is left of the AI group", () => {
    expect(build("ADMIN", []).agentChildren.map((i) => i.href)).toEqual(["/automations"]);
  });

  it("a CLIENT no longer gets My Plan, so the Account group is empty", () => {
    expect(build("CLIENT", []).accountItems).toEqual([]);
  });

  it("the AI group is empty when Automations is not offered either", () => {
    expect(build("ADMIN", [], { features: ["tool:content"] }).agentChildren).toEqual([]);
  });

  it("switching modules back on shows them again", () => {
    const all = PLATFORM_MODULES.map((m) => m.key);
    const hrefs = hrefsOf(build("ADMIN", all));
    // /plan is a CLIENT-only entry, checked below.
    const elsewhere = ["/plan"];
    for (const m of PLATFORM_MODULES) for (const h of m.nav.filter((h) => !elsewhere.includes(h))) expect(hrefs).toContain(h);
    expect(build("CLIENT", ["billing"]).accountItems.map((i) => i.href)).toEqual(["/plan"]);
  });

  it("Websites is for our team's three roles, only while its module is on", () => {
    for (const role of ["ADMIN", "MANAGER", "MEMBER"]) {
      // Not a per-agency feature: an agency's feature list doesn't hide it.
      for (const features of [null, ["tool:content"]]) {
        expect(build(role, ["websites"], { features }).troubleshoot.map((i) => i.href)).toContain("/websites");
        expect(hrefsOf(build(role, [], { features }))).not.toContain("/websites");
      }
    }
    for (const enabled of [[], ["websites"]]) expect(hrefsOf(build("CLIENT", enabled))).not.toContain("/websites");
  });
});

describe("agent MCP endpoint", () => {
  it("is not hidden by the module proxy, even with every module off", () => {
    expect(hiddenModuleDecision("/api/agent-mcp", [])).toBe("pass");
  });
});

describe("team MCP endpoint", () => {
  it("is not hidden by the module proxy, even with every module off", () => {
    expect(hiddenModuleDecision("/api/team-mcp", [])).toBe("pass");
  });
});
