/**
 * @jest-environment node
 */
// "See what the client sees": the live report inside the portal, own clients only, no platform brand.
import { renderToStaticMarkup } from "react-dom/server";
import type { ReactElement } from "react";
import type { ClientReport } from "@/lib/reports/client-report";

const portalAuth = jest.fn();
jest.mock("@/lib/auth", () => ({ portalAuth }));
jest.mock("next/navigation", () => ({
  redirect: jest.fn((to: string) => {
    throw new Error(`redirect:${to}`);
  }),
  notFound: jest.fn(() => {
    throw new Error("notFound");
  }),
}));
const ROWS = [
  { id: "c1", agencyId: "agA", businessName: "Smith Plumbing", status: "ACTIVE", project: null },
  { id: "c2", agencyId: "agB", businessName: "B Roofing", status: "ACTIVE", project: null },
];
jest.mock("@/lib/tenant/db", () => ({
  tenantDb: (agencyId: string) => ({
    clientAccount: {
      findFirst: async ({ where }: { where: { id: string } }) => ROWS.find((r) => r.agencyId === agencyId && r.id === where.id) ?? null,
    },
  }),
}));
jest.mock("@/lib/prisma", () => new Proxy({}, { get: () => jest.fn() }));

const report: ClientReport = {
  client: { name: "Smith Plumbing" },
  agency: { brandName: "Bright Agency", logoUrl: null, accent: "#0f6e6a" },
  month: "2026-12",
  months: ["2026-12", "2026-11"],
  hero: { beforeAfter: null, calls: null, third: null },
  kpis: [],
  topSearches: [],
  rankings: null,
  mapGrid: null,
  aiVisibility: null,
  notes: [],
  empty: false,
  analytics: { search: null, channels: null, profile: null, history: null },
  headline: [],
  verdict: "More people found you this month.",
  analyticsVerdict: "",
  goals: { goal: "Double calls", strategy: "", roadmap: [], startedOn: "2026-11-01", progress: 1 } as unknown as ClientReport["goals"],
  workDone: { items: [], more: 0 },
  live: null,
  plan: null,
  comingUpTasks: [],
  liveFallback: null,
};
const getLive = jest.fn(async () => report);
const getMonth = jest.fn(async () => report);
jest.mock("@/lib/reports/client-report", () => ({
  ...jest.requireActual("@/lib/reports/client-report"),
  getLiveClientReport: (...a: unknown[]) => (getLive as unknown as (...x: unknown[]) => unknown)(...a),
  getClientReport: (...a: unknown[]) => (getMonth as unknown as (...x: unknown[]) => unknown)(...a),
}));

import Page from "../clients/[clientId]/report/page";

const render = async (clientId: string, sp: Record<string, string> = {}) =>
  renderToStaticMarkup((await Page({ params: Promise.resolve({ clientId }), searchParams: Promise.resolve(sp) })) as ReactElement);

beforeEach(() => {
  portalAuth.mockResolvedValue({ agencyId: "agA" });
});

it("renders the client name, back link and the overview verdict", async () => {
  const html = await render("c1");
  expect(html).toContain("Smith Plumbing");
  expect(html).toContain("Back to Smith Plumbing");
  expect(html).toMatch(/<h1[^>]*>[^<]*More people found you this month\./);
  expect(getLive).toHaveBeenCalledWith("agA", "c1");
});

it("another agency's client is a 404", async () => {
  await expect(render("c2")).rejects.toThrow("notFound");
});

it("?view=work renders the work view", async () => {
  const html = await render("c1", { view: "work" });
  expect(html).toContain("Double calls");
});

it("keeps the preview base path in report links", async () => {
  const html = await render("c1", { view: "work" });
  expect(html).toContain('href="/portal/clients/c1/report');
  expect(html).not.toMatch(/href="\?/);
});

it("a past month reads that month's report", async () => {
  await render("c1", { month: "2026-11" });
  expect(getMonth).toHaveBeenCalled();
});

it("shows no platform brand", async () => {
  expect(await render("c1")).not.toMatch(/reporting ceo|agency seo|magnet|info@team\.marketing/i);
});

it("the preview is embedded: no <main>, no h-screen", async () => {
  const html = await render("c1");
  expect(html).not.toContain("<main");
  expect(html).not.toContain("h-screen");
  expect(html).toContain("client-report");
});

it("the embedded preview has no Save as PDF link and never prints", async () => {
  const cases: Record<string, string>[] = [{}, { view: "all" }, { view: "all", print: "1" }];
  for (const sp of cases) {
    const html = await render("c1", sp);
    expect(html).not.toContain("print=1");
    expect(html).not.toContain("Save as PDF");
  }
});

it("the standalone view still has Save as PDF", () => {
  const { ClientReportView } = jest.requireActual("@/components/client-report/ClientReportView");
  const { createElement } = jest.requireActual("react");
  const html = renderToStaticMarkup(createElement(ClientReportView, { report, view: "overview", linkFor: () => "?view=all" }));
  expect(html).toContain("print=1");
});

it("the standalone view still renders <main>", () => {
  const { ClientReportView } = jest.requireActual("@/components/client-report/ClientReportView");
  const { createElement } = jest.requireActual("react");
  const html = renderToStaticMarkup(createElement(ClientReportView, { report, view: "overview", linkFor: () => "?" }));
  expect(html).toContain("<main");
  expect(html).toContain("h-screen");
});
