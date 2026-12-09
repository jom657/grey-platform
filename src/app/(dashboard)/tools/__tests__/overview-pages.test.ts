/**
 * @jest-environment node
 */
// The team's /tools/{gbp,lsa,content,seo-fixes} pages are cross-agency overviews (spec §6.5): rows
// from loadToolOverview under the switcher scope, each opening the agency's portal tool page, plus
// the team-only header controls that moved off the old all-client pages.
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";

jest.mock("next/navigation", () => ({ useRouter: () => ({ refresh: jest.fn() }), redirect: jest.fn() }));
jest.mock("next/link", () => ({
  __esModule: true,
  default: (p: { href: string; children: React.ReactNode }) => React.createElement("a", { href: p.href }, p.children),
}));
const requireAdminOrManager = jest.fn();
jest.mock("@/lib/agents/auth", () => ({ requireAdminOrManager: () => requireAdminOrManager() }));
const getAgencyScope = jest.fn();
jest.mock("@/lib/agencies/scope", () => ({ getAgencyScope: () => getAgencyScope() }));
const scopeAllowsFeature = jest.fn();
jest.mock("@/lib/agencies/features", () => ({ scopeAllowsFeature: (s: unknown, f: string) => scopeAllowsFeature(s, f) }));
const loadToolOverview = jest.fn();
jest.mock("@/lib/tool-pages/overview", () => ({ loadToolOverview: (t: string, s: unknown) => loadToolOverview(t, s) }));
jest.mock("@/actions/gbp", () => ({
  getGbpConfigured: jest.fn(async () => true),
  listUnlinkedGbpLocations: jest.fn(async () => [{ name: "accounts/1/locations/9", title: "Loose Location", address: "1 Road" }]),
  syncAllGbpClients: jest.fn(),
  suggestGbpBackfill: jest.fn(),
  applyGbpBackfill: jest.fn(),
}));
jest.mock("@/actions/lsa-automation", () => ({
  reconcileAllActiveLsa: jest.fn(),
  getLsaSchedulerDiagnostics: jest.fn(),
  runLsaAutoFetchNow: jest.fn(),
}));
jest.mock("@/actions/seo-fixes", () => ({ updateSeoAutopilotDailyCap: jest.fn() }));
jest.mock("@/lib/seo-autopilot/limits", () => ({ checkAutopilotRunAllowed: jest.fn(async () => ({ ok: true, used: 3, cap: 20 })) }));
jest.mock("@/components/shared/FeatureNotEnabled", () => ({ FeatureNotEnabled: () => "FEATURE-OFF" }));
jest.mock("@/components/tools/content/YoutubeConnectToast", () => ({ YoutubeConnectToast: () => null }));
jest.mock("@/components/tools/content/MetaConnectToast", () => ({ MetaConnectToast: () => null }));
jest.mock("@/components/tools/content/SocialConnectToast", () => ({ SocialConnectToast: () => null }));

import GbpPage from "../gbp/page";
import GbpUnlinkedPage from "../gbp/unlinked/page";
import LsaPage from "../lsa/page";
import ContentPage from "../content/page";
import SeoFixesPage from "../seo-fixes/page";

const A = "agA";
const B = "agB";
const data = {
  rows: [
    { agencyId: B, name: "Glos Digital", on: 0, setup: 4, problem: 1, review: 0 },
    { agencyId: A, name: "Agency Designs", on: 3, setup: 1, problem: 0, review: 4 },
  ],
  off: 6,
};
const sp = () => Promise.resolve({});
const pages: [string, () => Promise<React.ReactElement>][] = [
  ["gbp", () => GbpPage()],
  ["lsa", () => LsaPage()],
  ["content", () => ContentPage({ searchParams: sp() })],
  ["seo-fixes", () => SeoFixesPage()],
];
const html = async (el: Promise<React.ReactElement>) => renderToStaticMarkup(await el);
/** The visible text (tags dropped). */
const text = (h: string) => h.replace(/<[^>]+>/g, "").replace(/&#x27;/g, "'");

beforeEach(() => {
  jest.clearAllMocks();
  requireAdminOrManager.mockResolvedValue({ userId: "u1", role: "ADMIN" });
  getAgencyScope.mockResolvedValue(null);
  scopeAllowsFeature.mockResolvedValue(true);
  loadToolOverview.mockImplementation(async (_t: string, scope: string | null) =>
    scope ? { rows: data.rows.filter((r) => r.agencyId === scope), off: 0 } : data,
  );
});

describe.each(pages)("/tools/%s overview", (tool, render) => {
  it("renders one row per agency from the counts, each opening its portal tool page", async () => {
    const out = await html(render());
    expect(loadToolOverview).toHaveBeenCalledWith(tool, null);
    expect(out).toContain("Glos Digital");
    expect(out).toContain("Agency Designs");
    expect(out.indexOf("Glos Digital")).toBeLessThan(out.indexOf("Agency Designs"));
    expect(out).toContain(`href="/admin/agencies/${B}/tools/${tool}"`);
    expect(out).toContain(`href="/admin/agencies/${A}/tools/${tool}"`);
    expect(text(out)).toMatch(/6 agencies don't have (Business Profile|Local Services Ads|Content|SEO Fixes)/);
    expect(text(out)).toContain("2 agencies use it");
    expect(out).not.toMatch(/magnet/i);
  });

  it("the switcher scope limits it to that agency's row", async () => {
    getAgencyScope.mockResolvedValue(A);
    const out = await html(render());
    expect(loadToolOverview).toHaveBeenCalledWith(tool, A);
    expect(out).toContain("Agency Designs");
    expect(out).not.toContain("Glos Digital");
    expect(out).not.toContain("don&#x27;t have");
  });

  it("a scoped agency without the tool gets FeatureNotEnabled and no overview read", async () => {
    getAgencyScope.mockResolvedValue(A);
    scopeAllowsFeature.mockResolvedValue(false);
    expect(await html(render())).toBe("FEATURE-OFF");
    expect(scopeAllowsFeature).toHaveBeenCalledWith(A, `tool:${tool}`);
    expect(loadToolOverview).not.toHaveBeenCalled();
  });

  it("keeps the team guard (a refused role never reads the overview)", async () => {
    requireAdminOrManager.mockRejectedValue(new Error("Forbidden: internal team role required"));
    await expect(render()).rejects.toThrow("Forbidden");
    expect(loadToolOverview).not.toHaveBeenCalled();
  });
});

describe("team-only header controls", () => {
  it("GBP: Sync all and the unlinked locations page", async () => {
    const out = await html(GbpPage());
    expect(out).toContain("Sync all");
    expect(out).toContain('href="/tools/gbp/unlinked"');
    const unlinked = await html(GbpUnlinkedPage());
    expect(unlinked).toContain("Loose Location");
    expect(unlinked).toContain("Suggest matches");
  });

  it("LSA: Reconcile all and the auto-fetch check for ADMIN / MANAGER only", async () => {
    for (const role of ["ADMIN", "MANAGER"]) {
      requireAdminOrManager.mockResolvedValue({ userId: "u1", role });
      const out = text(await html(LsaPage()));
      expect(out).toContain("Reconcile all");
      expect(out).toContain("Auto-fetch");
    }
    requireAdminOrManager.mockResolvedValue({ userId: "u1", role: "MEMBER" });
    const member = text(await html(LsaPage()));
    expect(member).not.toContain("Reconcile all");
    expect(member).not.toContain("Auto-fetch");
  });

  it("Content: writing rules link for ADMIN / MANAGER only", async () => {
    expect(await html(ContentPage({ searchParams: sp() }))).toContain('href="/automations/blog-social?tab=settings"');
    requireAdminOrManager.mockResolvedValue({ userId: "u1", role: "MEMBER" });
    expect(await html(ContentPage({ searchParams: sp() }))).not.toContain("/automations/blog-social");
  });

  it("SEO Fixes: the cap is editable by ADMIN, the team view link is for ADMIN / MANAGER", async () => {
    const admin = await html(SeoFixesPage());
    expect(admin).toContain("runs today 3/20");
    expect(admin).toContain("<button");
    expect(admin).toContain('href="/tools/seo-fixes/all"');

    requireAdminOrManager.mockResolvedValue({ userId: "u1", role: "MANAGER" });
    const manager = await html(SeoFixesPage());
    expect(manager).toContain("runs today 3/20");
    expect(manager).not.toContain("<button");
    expect(manager).toContain('href="/tools/seo-fixes/all"');

    requireAdminOrManager.mockResolvedValue({ userId: "u1", role: "MEMBER" });
    expect(await html(SeoFixesPage())).not.toContain("/tools/seo-fixes/all");
  });
});
