/**
 * @jest-environment node
 */
// Preview reads take the same path as the owner's: the portal pages read
// through tenantDb(<preview agency>). Two agencies, A and B: a preview of A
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
  { id: "a1", agencyId: "agA", businessName: "A Plumbing", status: "ACTIVE", project: null },
  { id: "b1", agencyId: "agB", businessName: "B Roofing", status: "ACTIVE", project: null },
];
const tenantCalls: string[] = [];
jest.mock("@/lib/tenant/db", () => ({
  tenantDb: (agencyId: string) => {
    tenantCalls.push(agencyId);
    const mine = ROWS.filter((r) => r.agencyId === agencyId);
    return {
      clientAccount: {
        findMany: async () => mine,
        findFirst: async ({ where }: { where: { id: string } }) => mine.find((r) => r.id === where.id) ?? null,
      },
    };
  },
}));
const prismaTouched = jest.fn();
jest.mock("@/lib/prisma", () => new Proxy({}, { get: () => prismaTouched }));

jest.mock("@/lib/portal/onboarding", () => ({ getPortalOnboarding: jest.fn(async () => null) }));
jest.mock("@/lib/portal/automations", () => ({ getPortalAutomations: jest.fn(async () => []) }));
jest.mock("@/lib/portal/reports", () => ({ getPortalReport: jest.fn(async () => null) }));
jest.mock("@/lib/portal/analytics", () => ({
  ...jest.requireActual("@/lib/portal/analytics"),
  getPortalAnalyticsHome: jest.fn(async () => null),
  getPortalClientAnalytics: jest.fn(async () => null),
}));
jest.mock("@/components/portal/PortalOnboardingForm", () => ({ PortalOnboardingForm: () => null }));
jest.mock("@/components/portal/PortalAutomations", () => ({ PortalAutomations: () => null }));
jest.mock("@/components/portal/PortalReports", () => ({ PortalReports: () => null }));

import PortalHome from "@/app/(portal)/portal/page";
import PortalClientPage from "@/app/(portal)/portal/clients/[clientId]/page";

const previewA = { agencyId: "agA", agencyRole: "OWNER", preview: true, actorUserId: "admin1" };

function text(node: unknown): string {
  if (node == null || typeof node === "boolean") return "";
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(text).join(" ");
  const el = node as ReactElement<{ children?: unknown }>;
  return text(el.props?.children);
}

/** Names of the function components in an (unrendered) element tree. */
function componentNames(node: unknown): string[] {
  if (node == null || typeof node !== "object") return [];
  if (Array.isArray(node)) return node.flatMap(componentNames);
  const el = node as ReactElement<{ children?: unknown }>;
  const own = typeof el.type === "function" ? [(el.type as { name: string }).name] : [];
  return [...own, ...componentNames(el.props?.children)];
}

beforeEach(() => {
  jest.clearAllMocks();
  tenantCalls.length = 0;
});

it("a preview of agency A lists only A's clients, read through tenantDb(A)", async () => {
  portalAuth.mockResolvedValue(previewA);
  const out = text(await PortalHome());
  expect(out).toContain("A Plumbing");
  expect(out).not.toContain("B Roofing");
  expect(tenantCalls).toEqual(["agA"]);
  expect(prismaTouched).not.toHaveBeenCalled();
});

it("a preview of agency A can't open agency B's client by id", async () => {
  portalAuth.mockResolvedValue(previewA);
  await expect(
    PortalClientPage({ params: Promise.resolve({ clientId: "b1" }), searchParams: Promise.resolve({}) }),
  ).rejects.toThrow("notFound");
  expect(tenantCalls.every((a) => a === "agA")).toBe(true);
});

it("a real owner of B sees B's clients exactly as before", async () => {
  portalAuth.mockResolvedValue({ userId: "o1", agencyId: "agB", agencyRole: "OWNER", preview: false });
  const out = text(await PortalHome());
  expect(out).toContain("B Roofing");
  expect(out).not.toContain("A Plumbing");
});

it("no portal context sends the visitor to sign-in", async () => {
  portalAuth.mockResolvedValue(null);
  await expect(PortalHome()).rejects.toThrow("redirect:/client-login");
});

it("an analytics store outage still renders the client list and the client page", async () => {
  const analytics = jest.requireMock("@/lib/portal/analytics") as Record<string, jest.Mock>;
  analytics.getPortalAnalyticsHome.mockResolvedValueOnce({ state: "unavailable" });
  analytics.getPortalClientAnalytics.mockResolvedValueOnce({ state: "unavailable" });
  portalAuth.mockResolvedValue({ userId: "o1", agencyId: "agA", agencyRole: "OWNER", preview: false });
  const home = await PortalHome();
  expect(text(home)).toContain("A Plumbing");
  expect(componentNames(home)).toContain("PortalAnalyticsUnavailable");
  const page = await PortalClientPage({ params: Promise.resolve({ clientId: "a1" }), searchParams: Promise.resolve({}) });
  expect(componentNames(page)).toContain("PortalAnalyticsUnavailable");
});
