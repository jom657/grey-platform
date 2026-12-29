import { Globe } from "lucide-react";
import { buildSidebarNav } from "../sidebar-nav";
import { isPathHidden } from "@/lib/platform/modules";

const build = (
  role: string,
  enabled: string[] = [],
  extra: { features?: string[] | null; clientProjects?: boolean; agencyView?: boolean; whiteLabelView?: boolean } = {},
) =>
  buildSidebarNav({
    userRole: role,
    hasClientProjects: extra.clientProjects ?? true,
    enabledFeatures: extra.features ?? null,
    isHidden: (h) => isPathHidden(h, enabled),
    agencyView: extra.agencyView,
    whiteLabelView: extra.whiteLabelView,
  });
const hrefs = (items: Array<{ href: string }>) => items.map((i) => i.href);

describe("agency-first sidebar (team roles)", () => {
  it("MEMBER gets Health, Agencies and Onboarding first, and no settings group (no AI usage)", () => {
    const nav = build("MEMBER");
    expect(hrefs(nav.primary)).toEqual(["/health", "/admin/agencies"]);
    expect(nav.settings).toEqual([]);
    expect(hrefs(nav.troubleshoot)).toEqual(expect.arrayContaining(["/tools/content", "/tools/seo-fixes", "/projects", "/my-tasks"]));
    expect(hrefs(nav.troubleshoot)).not.toContain("/tools/gbp");
    expect(hrefs(nav.troubleshoot)).not.toContain("/templates");
  });

  it("MANAGER also gets Analytics (no Clients in the all-agencies view), settings holds only AI usage", () => {
    const nav = build("MANAGER");
    expect(hrefs(nav.primary)).toEqual(["/health", "/admin/agencies", "/analytics"]);
    expect(hrefs(nav.settings)).toEqual(["/admin/ai-usage"]);
  });

  it("ADMIN gets the primary, troubleshoot and settings groups in the planned order", () => {
    const nav = build("ADMIN");
    expect(hrefs(nav.primary)).toEqual(["/health", "/admin/agencies", "/analytics"]);
    expect(hrefs(nav.troubleshoot)).toEqual([
      "/tools/content", "/tools/gbp", "/tools/seo-fixes", "/tools/lsa", "/projects", "/my-tasks",
    ]);
    expect(hrefs(nav.settings)).toEqual(["/admin/users", "/admin/settings", "/admin/whatsapp", "/admin/onboarding", "/admin/api-docs", "/admin/ai-usage"]);
    expect(nav.settings.find((i) => i.href === "/admin/onboarding")?.title).toBe("Onboarding templates");
  });

  it("hidden modules stay hidden for ADMIN and come back when enabled", () => {
    const off = [...hrefs(build("ADMIN").troubleshoot), ...hrefs(build("ADMIN").settings)];
    for (const h of ["/tools/photos", "/tools/vault", "/tools/video", "/tools/seo-utils", "/admin/api-keys", "/admin/departments", "/admin/integrations/crm", "/templates"]) {
      expect(off).not.toContain(h);
    }
    const on = build("ADMIN", ["photos", "vault", "video", "seo-utils", "api-keys", "departments", "crm", "templates"]);
    const all = [...hrefs(on.troubleshoot), ...hrefs(on.settings)];
    for (const h of ["/tools/photos", "/admin/api-keys", "/templates"]) expect(all).toContain(h);
  });

  it("a white-label agency's features still trim the tools", () => {
    const nav = build("ADMIN", [], { features: ["tool:content"] });
    expect(hrefs(nav.troubleshoot)).toEqual(["/tools/content"]);
  });

  it("agency view: Agency view first, then the company view's troubleshoot items", () => {
    for (const role of ["ADMIN", "MANAGER", "MEMBER"]) {
      for (const features of [null, ["tool:content", "tool:gbp"]]) {
        const agency = build(role, [], { agencyView: true, features });
        const company = build(role, [], { features });
        expect(agency.primary.map((i) => [i.title, i.href])).toEqual([["Agency view", "/portal"]]);
        expect(hrefs(agency.troubleshoot)).toEqual(hrefs(company.troubleshoot));
        // API docs are the team's own: not in the menu inside an agency.
        expect(hrefs(agency.settings)).toEqual(hrefs(company.settings).filter((h) => h !== "/admin/api-docs"));
        expect(hrefs(agency.primary)).not.toContain("/analytics/clients");
      }
    }
  });

  it("agency view: ADMIN keeps admin settings, MANAGER only AI usage, MEMBER none", () => {
    expect(hrefs(build("ADMIN", [], { agencyView: true }).settings)).toContain("/admin/settings");
    expect(hrefs(build("MANAGER", [], { agencyView: true }).settings)).toEqual(["/admin/ai-usage"]);
    expect(build("MEMBER", [], { agencyView: true }).settings).toEqual([]);
  });

  it("agency view: MEMBER and MANAGER troubleshoot follow role rules", () => {
    expect(hrefs(build("MEMBER", [], { agencyView: true }).troubleshoot)).toEqual(
      expect.arrayContaining(["/tools/content", "/tools/seo-fixes", "/projects", "/my-tasks"]),
    );
    expect(hrefs(build("MEMBER", [], { agencyView: true }).troubleshoot)).not.toContain("/tools/gbp");
    expect(hrefs(build("MANAGER", [], { agencyView: true }).troubleshoot)).toContain("/tools/gbp");
  });
});

describe("Websites", () => {
  it("sits right after the tools, with and without an agency picked", () => {
    const order = ["/tools/content", "/tools/gbp", "/tools/seo-fixes", "/tools/lsa", "/websites", "/projects", "/my-tasks"];
    for (const agencyView of [false, true]) {
      const items = build("ADMIN", ["websites"], { agencyView }).troubleshoot;
      expect(hrefs(items)).toEqual(order);
      expect(items.find((i) => i.href === "/websites")).toMatchObject({ title: "Websites", icon: Globe });
    }
  });
});

describe("house agency view (Magnet is a regular agency for features)", () => {
  it("filters tools by Magnet's stored features but keeps company pages", () => {
    const nav = build("ADMIN", [], { agencyView: true, features: ["tool:content"], whiteLabelView: false });
    const t = hrefs(nav.troubleshoot);
    expect(t).toContain("/tools/content");
    expect(t).not.toContain("/tools/gbp");
    expect(t).toContain("/projects");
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
