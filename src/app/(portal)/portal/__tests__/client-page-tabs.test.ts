/**
 * @jest-environment node
 */
// The agency's client page in three tabs: the starting tab follows setup, each tab loads only its own data.
import type { ReactElement } from "react";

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
  { id: "a1", agencyId: "agA", businessName: "A Plumbing", status: "ACTIVE", project: null, reportDay: 5, createdAt: new Date("2026-09-15T00:00:00Z") },
  { id: "b1", agencyId: "agB", businessName: "B Roofing", status: "ACTIVE", project: null, reportDay: null, createdAt: new Date("2026-09-15T00:00:00Z") },
];
jest.mock("@/lib/tenant/db", () => ({
  tenantDb: (agencyId: string) => {
    const mine = ROWS.filter((r) => r.agencyId === agencyId);
    return {
      clientAccount: { findFirst: async ({ where }: { where: { id: string } }) => mine.find((r) => r.id === where.id) ?? null },
    };
  },
}));
jest.mock("@/lib/prisma", () => new Proxy({}, { get: () => jest.fn() }));

const linkedIds = jest.fn(async () => 0);
jest.mock("@/lib/agency-workspace/client-setup", () => ({
  ...jest.requireActual("@/lib/agency-workspace/client-setup"),
  countLinkedIds: (...a: unknown[]) => (linkedIds as unknown as (...x: unknown[]) => Promise<number>)(...a),
}));
const getOnboarding = jest.fn(async () => null);
jest.mock("@/lib/portal/onboarding", () => ({ getPortalOnboarding: (...a: unknown[]) => (getOnboarding as unknown as (...x: unknown[]) => unknown)(...a) }));
const getAutomations = jest.fn(async () => []);
jest.mock("@/lib/portal/automations", () => ({ getPortalAutomations: (...a: unknown[]) => (getAutomations as unknown as (...x: unknown[]) => unknown)(...a) }));
const getReport = jest.fn(async () => null);
jest.mock("@/lib/portal/reports", () => ({ getPortalReport: (...a: unknown[]) => (getReport as unknown as (...x: unknown[]) => unknown)(...a) }));
const getAnalytics = jest.fn(async () => ({
  state: "ready",
  window: "30d",
  windowLabel: "Last 30 days",
  links: { gsc: true },
  kpis: {},
  sections: {},
}));
jest.mock("@/lib/portal/analytics", () => ({
  ...jest.requireActual("@/lib/portal/analytics"),
  getPortalClientAnalytics: (...a: unknown[]) => (getAnalytics as unknown as (...x: unknown[]) => unknown)(...a),
}));
const goalsMock = jest.fn(async () => null as null | { goal: string });
jest.mock("@/lib/reports/goals", () => ({ getGoals: (...a: unknown[]) => (goalsMock as unknown as (...x: unknown[]) => unknown)(...a) }));
const activeLink = { revokedAt: null, expired: false };
const linkRows = jest.fn(() => [] as unknown[]);
jest.mock("@/lib/reports/links", () => ({ listReportLinks: jest.fn(async () => []), toLinkRows: () => linkRows() }));
jest.mock("@/lib/reports/notes", () => ({ listAllReportNotes: jest.fn(async () => []) }));
jest.mock("@/lib/reports/work-panel-data", () => ({
  loadWorkPanelData: jest.fn(async () => ({ month: "2026-12", current: "2026-12", previous: "2026-11", dateRange: {}, items: [{ hidden: false }, { hidden: true }], more: 0, manual: [{}], plan: null })),
}));

import PortalClientPage from "@/app/(portal)/portal/clients/[clientId]/page";

const owner = { userId: "o1", agencyId: "agA", agencyRole: "OWNER", preview: false };

function componentNames(node: unknown): string[] {
  if (node == null || typeof node !== "object") return [];
  if (Array.isArray(node)) return node.flatMap(componentNames);
  const el = node as ReactElement<{ children?: unknown }>;
  const own = typeof el.type === "function" ? [(el.type as { name: string }).name] : [];
  return [...own, ...componentNames(el.props?.children)];
}

const render = async (sp: Record<string, string> = {}, clientId = "a1") =>
  componentNames(await PortalClientPage({ params: Promise.resolve({ clientId }), searchParams: Promise.resolve(sp) }));

function allDone() {
  linkedIds.mockResolvedValue(2);
  goalsMock.mockResolvedValue({ goal: "More calls" });
  linkRows.mockReturnValue([activeLink]);
}

beforeEach(() => {
  jest.clearAllMocks();
  linkedIds.mockResolvedValue(0);
  goalsMock.mockResolvedValue(null);
  linkRows.mockReturnValue([]);
  portalAuth.mockResolvedValue(owner);
});

it("opens on Setup while a step is open", async () => {
  const names = await render();
  expect(names).toContain("ClientGoalsCard");
  expect(names).not.toContain("ClientWorkPanel");
});

it("opens on This month when every step is done", async () => {
  allDone();
  const names = await render();
  expect(names).toContain("ClientWorkPanel");
  expect(names).toContain("ReportNotes");
  expect(names).not.toContain("ClientGoalsCard");
  expect(getAnalytics).not.toHaveBeenCalled();
  expect(getAutomations).not.toHaveBeenCalled();
});

it("?tab=results shows the analytics summary, not the work panel", async () => {
  const names = await render({ tab: "results" });
  expect(names).toContain("PortalClientSummary");
  expect(names).not.toContain("ClientWorkPanel");
  expect(getAutomations).not.toHaveBeenCalled();
});

it("shows the checklist and tabs on every tab", async () => {
  for (const tab of ["this-month", "results", "setup"]) {
    const names = await render({ tab });
    expect(names).toContain("SetupChecklist");
    expect(names).toContain("ClientPageTabs");
  }
});

it("Setup renders accounts, report day, report link and automations", async () => {
  const names = await render({ tab: "setup" });
  for (const n of ["PortalAccountsCard", "ReportDayCard", "ReportLinkPanel"]) expect(names).toContain(n);
  expect(getAutomations).toHaveBeenCalled();
});

it("agency A can't open agency B's client", async () => {
  await expect(render({}, "b1")).rejects.toThrow("notFound");
});
