/**
 * @jest-environment node
 */
// "See what the client sees" for the team: admins and managers only, the agency in the URL must own the client.
import { renderToStaticMarkup } from "react-dom/server";
import type { ReactElement } from "react";
import type { ClientReport } from "@/lib/reports/client-report";

jest.mock("next/navigation", () => ({
  redirect: jest.fn((to: string) => {
    throw new Error(`redirect:${to}`);
  }),
  notFound: jest.fn(() => {
    throw new Error("notFound");
  }),
}));
jest.mock("@/lib/auth", () => ({ auth: jest.fn(), portalAuth: jest.fn() }));
const requireAdminOrManager = jest.fn(async () => ({ userId: "u1", role: "ADMIN" }));
jest.mock("@/lib/agents/auth", () => ({
  requireAdminOrManager: (...a: unknown[]) => (requireAdminOrManager as unknown as (...x: unknown[]) => unknown)(...a),
}));
const ROWS = [
  { id: "a1", agencyId: "agA", businessName: "Smith Plumbing" },
  { id: "b1", agencyId: "agB", businessName: "B Roofing" },
];
const findFirst = jest.fn(async ({ where }: { where: { id: string; agencyId: string } }) => {
  const r = ROWS.find((x) => x.id === where.id && x.agencyId === where.agencyId);
  return r ? { id: r.id, businessName: r.businessName } : null;
});
jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  prisma: { clientAccount: { findFirst: (...a: unknown[]) => (findFirst as unknown as (...x: unknown[]) => unknown)(...a) } },
  default: {},
}));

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

import Page from "../[agencyId]/clients/[clientId]/report/page";

const render = async (agencyId: string, clientId: string, sp: Record<string, string> = {}) =>
  renderToStaticMarkup(
    (await Page({ params: Promise.resolve({ agencyId, clientId }), searchParams: Promise.resolve(sp) })) as ReactElement,
  );

beforeEach(() => {
  jest.clearAllMocks();
});

it("renders the agency's own client", async () => {
  const html = await render("agA", "a1");
  expect(html).toContain("Back to Smith Plumbing");
  expect(getLive).toHaveBeenCalledWith("agA", "a1");
});

it("another agency's client is a 404 and reads no report", async () => {
  await expect(render("agA", "b1")).rejects.toThrow("notFound");
  expect(findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: { id: "b1", agencyId: "agA" } }));
  expect(getLive).not.toHaveBeenCalled();
  expect(getMonth).not.toHaveBeenCalled();
});

it("keeps the team preview base path in report links", async () => {
  const html = await render("agA", "a1", { view: "work" });
  expect(html).toContain('href="/admin/agencies/agA/clients/a1/report');
  expect(html).toContain('href="/admin/agencies/agA/clients/a1"');
  expect(html).not.toMatch(/href="\?/);
});

it("refused by requireAdminOrManager: no client lookup, no report", async () => {
  requireAdminOrManager.mockRejectedValueOnce(new Error("Forbidden: internal team role required"));
  await expect(render("agA", "a1")).rejects.toThrow("Forbidden");
  expect(findFirst).not.toHaveBeenCalled();
  expect(getLive).not.toHaveBeenCalled();
});

it("the embedded preview has no Save as PDF link", async () => {
  const html = await render("agA", "a1", { view: "all", print: "1" });
  expect(html).not.toContain("print=1");
  expect(html).not.toContain("Save as PDF");
});
