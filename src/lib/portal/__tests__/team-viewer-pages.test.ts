/**
 * @jest-environment node
 */
// A team viewer's reads take the same path as the owner's: the portal pages read
// through tenantDb(<picked agency>). Two agencies, A and B: a team MEMBER in A
// lists only A's clients and B's client id is "not found".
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

// A fake tenantDb over two agencies' rows: it scopes exactly like the real one
// (only the given agency's rows), and records which agency each read used.
const ROWS = [
  { id: "a1", agencyId: "agA", businessName: "A Plumbing", status: "ACTIVE", project: null, website: null, unusedServices: [], reportDay: null, dataSources: [], createdAt: new Date("2026-09-15T00:00:00Z") },
  { id: "b1", agencyId: "agB", businessName: "B Roofing", status: "ACTIVE", project: null, website: null, unusedServices: [], reportDay: null, dataSources: [], createdAt: new Date("2026-09-15T00:00:00Z") },
];
const tenantCalls: string[] = [];
jest.mock("@/lib/tenant/db", () => ({
  tenantDb: (agencyId: string) => {
    tenantCalls.push(agencyId);
    const mine = ROWS.filter((r) => r.agencyId === agencyId);
    return {
      clientDataSourceId: { count: async () => 0 },
      clientAccount: {
        findMany: async () => mine,
        findFirst: async ({ where }: { where: { id: string } }) => mine.find((r) => r.id === where.id) ?? null,
      },
    };
  },
}));
const prismaTouched = jest.fn();
jest.mock("@/lib/prisma", () => new Proxy({}, { get: () => prismaTouched }));
jest.mock("@/lib/agency-tasks/feature", () => ({ agencyHasTasks: jest.fn(async () => true) }));

jest.mock("@/lib/map-grids/feature", () => ({ agencyHasMapGrids: jest.fn(async () => false) }));
jest.mock("@/lib/portal/onboarding", () => ({ getPortalOnboarding: jest.fn(async () => null) }));
jest.mock("@/lib/portal/automations", () => ({ getPortalAutomations: jest.fn(async () => []) }));
jest.mock("@/lib/reports/monthly/tab-data", () => ({ loadReportTab: jest.fn(async () => null), reportReadyFor: jest.fn(async () => false) }));
jest.mock("@/lib/portal/analytics", () => ({
  ...jest.requireActual("@/lib/portal/analytics"),
  getPortalAnalyticsHome: jest.fn(async () => null),
  getPortalClientAnalytics: jest.fn(async () => null),
}));
// Report links and notes are platform-only models read with the agency id (not tenantDb); stubbed so
// the client page renders without a database.
jest.mock("@/lib/reports/links", () => ({ listReportLinks: jest.fn(async () => []), currentReportLink: jest.fn(async () => null), toLinkRows: jest.fn(() => []) }));
jest.mock("@/lib/reports/goals", () => ({ getGoals: jest.fn(async () => null) }));
// The agency brand (the This month panel scrubs task titles with it) is a platform-level read, stubbed too.
jest.mock("@/lib/platform/agency-brand", () => ({ getAgencyBrand: jest.fn(async () => ({ name: "A Agency", logoUrl: null })) }));
// The agency's enabled agents (Agency is platform-only, read with the agency id) are stubbed too.
jest.mock("@/lib/agency-agents/enabled", () => ({ loadEnabledAgents: jest.fn(async () => []), enabledAgents: jest.fn(() => []) }));
// react-markdown is ESM-only; the agent chat sheet (via the team clients table) pulls it in.
jest.mock("@/components/agency-agents/Markdown", () => ({ Markdown: () => null }));
jest.mock("@/components/portal/PortalOnboardingForm", () => ({ PortalOnboardingForm: () => null }));
jest.mock("@/components/portal/PortalAutomations", () => ({ PortalAutomations: () => null }));
// A team viewer's extras on the Clients page (Health, checklist, board) are team-only platform
// reads by design (src/lib/agencies/team-portal.ts); stubbed so the client list's own path shows.
const teamExtras = jest.fn(async () => ({
  clientEmail: { state: "ON", startsAt: new Date("2026-11-01T00:00:00Z") },
  health: { openCount: 0, needsAttention: [], agencies: [] },
  board: { rows: [], counts: { full: 0, partial: 0, none: 0 } },
  steps: [],
}));
jest.mock("@/lib/agencies/team-portal", () => ({ loadTeamClientsExtras: () => teamExtras() }));
// The agency's own logins (AgencyConnection) are a platform-only model read with the session's agency id.
jest.mock("@/lib/agencies/portal-settings-data", () => ({ loadBrokenOwnLogins: jest.fn(async () => []) }));

import PortalHome from "@/app/(portal)/portal/page";
import PortalClientPage from "@/app/(portal)/portal/clients/[clientId]/page";

const memberInA = { agencyId: "agA", viewer: "team", userId: "admin1", teamRole: "MEMBER", canWrite: false };

/** Names of the function components in an (unrendered) element tree. */
function componentNames(node: unknown): string[] {
  if (node == null || typeof node !== "object") return [];
  if (Array.isArray(node)) return node.flatMap(componentNames);
  const el = node as ReactElement<{ children?: unknown }>;
  const own = typeof el.type === "function" ? [(el.type as { name: string }).name] : [];
  return [...own, ...componentNames(el.props?.children)];
}

/** Business names on the Clients page (an unrendered element; its rows ride in props). */
function boardNames(node: unknown): string[] {
  if (node == null || typeof node !== "object") return [];
  if (Array.isArray(node)) return node.flatMap(boardNames);
  const el = node as ReactElement<{ children?: unknown; clients?: { businessName: string }[] }>;
  const own = el.props?.clients?.map((r) => r.businessName) ?? [];
  return [...own, ...boardNames(el.props?.children)];
}

beforeEach(() => {
  jest.clearAllMocks();
  tenantCalls.length = 0;
});

it("a team MEMBER in agency A lists only A's clients, read through tenantDb(A)", async () => {
  portalAuth.mockResolvedValue(memberInA);
  const names = boardNames(await PortalHome());
  expect(names).toEqual(["A Plumbing"]);
  expect(new Set(tenantCalls)).toEqual(new Set(["agA"]));
  expect(prismaTouched).not.toHaveBeenCalled();
});

it("a team MEMBER in agency A can't open agency B's client by id", async () => {
  portalAuth.mockResolvedValue(memberInA);
  await expect(
    PortalClientPage({ params: Promise.resolve({ clientId: "b1" }), searchParams: Promise.resolve({}) }),
  ).rejects.toThrow("notFound");
  expect(tenantCalls.every((a) => a === "agA")).toBe(true);
});

it("a real owner of B sees B's clients exactly as before", async () => {
  portalAuth.mockResolvedValue({ userId: "o1", agencyId: "agB", agencyRole: "OWNER", viewer: "agency", canWrite: true });
  const names = boardNames(await PortalHome());
  expect(names).toEqual(["B Roofing"]);
});

it("no portal context sends the visitor to sign-in", async () => {
  portalAuth.mockResolvedValue(null);
  await expect(PortalHome()).rejects.toThrow("redirect:/client-login");
});

it("an analytics store outage still renders the client list and the client page", async () => {
  const analytics = jest.requireMock("@/lib/portal/analytics") as Record<string, jest.Mock>;
  analytics.getPortalClientAnalytics.mockResolvedValueOnce({ state: "unavailable" });
  portalAuth.mockResolvedValue({ userId: "o1", agencyId: "agA", agencyRole: "OWNER", viewer: "agency", canWrite: true });
  expect(boardNames(await PortalHome())).toEqual(["A Plumbing"]);
  const page = await PortalClientPage({ params: Promise.resolve({ clientId: "a1" }), searchParams: Promise.resolve({ tab: "results" }) });
  expect(componentNames(page)).toContain("PortalAnalyticsUnavailable");
});
