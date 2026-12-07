import { buildSidebarNav } from "../sidebar-nav";
import { isPathHidden } from "@/lib/platform/modules";

const build = (
  role: string,
  enabled: string[] = [],
  extra: { features?: string[] | null; clientProjects?: boolean; agencyView?: boolean } = {},
) =>
  buildSidebarNav({
    userRole: role,
    hasClientProjects: extra.clientProjects ?? true,
    enabledFeatures: extra.features ?? null,
    isHidden: (h) => isPathHidden(h, enabled),
    agencyView: extra.agencyView,
  });
const hrefs = (items: Array<{ href: string }>) => items.map((i) => i.href);

describe("agency-first sidebar (team roles)", () => {
  it("MEMBER gets Health, Agencies and Onboarding first, and no settings group", () => {
    const nav = build("MEMBER");
    expect(hrefs(nav.primary)).toEqual(["/health", "/admin/agencies", "/health/onboarding"]);
    expect(nav.settings).toEqual([]);
    expect(hrefs(nav.troubleshoot)).toEqual(expect.arrayContaining(["/tools/content", "/tools/seo-fixes", "/projects", "/my-tasks"]));
    expect(hrefs(nav.troubleshoot)).not.toContain("/tools/gbp");
    expect(hrefs(nav.troubleshoot)).not.toContain("/templates");
  });

  it("MANAGER also gets Analytics (no Clients in the all-agencies view), still no settings", () => {
    const nav = build("MANAGER");
    expect(hrefs(nav.primary)).toEqual(["/health", "/admin/agencies", "/health/onboarding", "/analytics"]);
    expect(nav.settings).toEqual([]);
  });

  it("ADMIN gets the primary, troubleshoot and settings groups in the planned order", () => {
    const nav = build("ADMIN");
    expect(hrefs(nav.primary)).toEqual(["/health", "/admin/agencies", "/health/onboarding", "/analytics"]);
    expect(hrefs(nav.troubleshoot)).toEqual([
      "/tools/content", "/tools/gbp", "/tools/seo-fixes", "/tools/lsa", "/projects", "/my-tasks",
    ]);
    expect(hrefs(nav.settings)).toEqual(["/admin/users", "/admin/settings", "/admin/whatsapp", "/admin/onboarding"]);
    expect(nav.settings.find((i) => i.href === "/admin/onboarding")?.title).toBe("Onboarding templates");
    expect(nav.primary.find((i) => i.href === "/health/onboarding")?.title).toBe("Onboarding");
  });

  it("hidden modules stay hidden for ADMIN and come back when enabled", () => {
    const off = [...hrefs(build("ADMIN").troubleshoot), ...hrefs(build("ADMIN").settings)];
    for (const h of ["/tools/photos", "/tools/vault", "/tools/video", "/tools/seo-utils", "/admin/api-keys", "/admin/departments", "/admin/integrations/crm", "/admin/api-docs", "/templates"]) {
      expect(off).not.toContain(h);
    }
    const on = build("ADMIN", ["photos", "vault", "video", "seo-utils", "api-keys", "departments", "crm", "api-docs", "templates"]);
    const all = [...hrefs(on.troubleshoot), ...hrefs(on.settings)];
    for (const h of ["/tools/photos", "/admin/api-keys", "/templates"]) expect(all).toContain(h);
  });

  it("a white-label agency's features still trim the tools", () => {
    const nav = build("ADMIN", [], { features: ["tool:content"] });
    expect(hrefs(nav.troubleshoot)).toEqual(["/tools/content"]);
  });

  it("agency view: ADMIN and MANAGER get only Clients and Analytics", () => {
    for (const role of ["ADMIN", "MANAGER"]) {
      for (const features of [null, ["tool:content", "tool:gbp"]]) {
        const nav = build(role, [], { agencyView: true, features });
        expect(hrefs(nav.primary)).toEqual(["/analytics/clients", "/analytics"]);
        expect(nav.troubleshoot).toEqual([]);
        expect(nav.settings).toEqual([]);
        expect(nav.agentChildren).toEqual([]);
      }
    }
  });

  it("agency view: a MEMBER keeps Health, Agencies and Onboarding, nothing else", () => {
    const nav = build("MEMBER", [], { agencyView: true });
    expect(hrefs(nav.primary)).toEqual(["/health", "/admin/agencies", "/health/onboarding"]);
    expect(nav.troubleshoot).toEqual([]);
  });
});

describe("CLIENT nav", () => {
  it("is exactly what it was before the agency-first change", () => {
    const nav = build("CLIENT");
    const plain = (items: Array<{ title: string; href: string; dataTour?: string }>) =>
      items.map(({ title, href, dataTour }) => ({ title, href, dataTour }));
    expect(plain(nav.accountItems)).toEqual([]);
    expect(plain(nav.analyticsItems)).toEqual([{ title: "Analytics", href: "/analytics", dataTour: "nav-analytics" }]);
    expect(plain(nav.agentChildren)).toEqual([{ title: "Automations", href: "/automations", dataTour: undefined }]);
    expect(plain(nav.toolsItems)).toEqual([]);
    expect(plain(nav.settingsItems)).toEqual([{ title: "Agencies", href: "/admin/agencies", dataTour: undefined }]);
    expect(nav.primary).toEqual([]);
    expect(nav.troubleshoot).toEqual([]);
    expect(nav.settings).toEqual([]);
  });
});
