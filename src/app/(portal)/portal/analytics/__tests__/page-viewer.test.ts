/**
 * @jest-environment node
 */
// The portal Analytics page renders the team's view for a team viewer and the agency's for agency staff.
import type { ReactElement } from "react";

const mockPortalAuth = jest.fn();
jest.mock("@/lib/auth", () => ({ portalAuth: () => mockPortalAuth() }));
jest.mock("next/navigation", () => ({ redirect: jest.fn() }));
jest.mock("@/actions/analytics", () => ({
  getAnalyticsOverview: jest.fn(async () => ({ configured: true })),
  listAnalyticsClientsForPicker: jest.fn(async () => []),
}));
jest.mock("@/components/analytics/AnalyticsOverviewView", () => ({ AnalyticsOverviewView: () => null }));
jest.mock("@/components/portal/PortalKpiStrip", () => ({ PortalAnalyticsUnavailable: () => null }));
jest.mock("@/lib/portal/analytics", () => ({ loadPortalStoreClients: jest.fn(async () => []) }));

import PortalAnalyticsPage from "../page";

async function viewerProp(): Promise<string> {
  const el = (await PortalAnalyticsPage({ searchParams: Promise.resolve({}) })) as ReactElement<{ children: ReactElement<{ viewer: string }> }>;
  return el.props.children.props.viewer;
}

it("a team viewer gets the team view", async () => {
  mockPortalAuth.mockResolvedValue({ viewer: "team", userId: "t", agencyId: "B", teamRole: "MEMBER", canWrite: false });
  expect(await viewerProp()).toBe("team");
});

it("agency staff keep the agency view", async () => {
  mockPortalAuth.mockResolvedValue({ viewer: "agency", userId: "u", agencyId: "B", agencyRole: "STAFF", canWrite: true });
  expect(await viewerProp()).toBe("agency");
});

async function liveLsaProp(): Promise<boolean | undefined> {
  const el = (await PortalAnalyticsPage({ searchParams: Promise.resolve({}) })) as ReactElement<{ children: ReactElement<{ liveLsa?: boolean }> }>;
  return el.props.children.props.liveLsa;
}

it("the live LSA panel (getLsaKpis: active ADMIN/MANAGER) shows only to a team viewer who may write", async () => {
  mockPortalAuth.mockResolvedValue({ viewer: "team", userId: "t", agencyId: "B", teamRole: "MANAGER", canWrite: true });
  expect(await liveLsaProp()).toBe(true);
  mockPortalAuth.mockResolvedValue({ viewer: "team", userId: "t", agencyId: "B", teamRole: "MEMBER", canWrite: false });
  expect(await liveLsaProp()).toBe(false);
  mockPortalAuth.mockResolvedValue({ viewer: "agency", userId: "u", agencyId: "B", agencyRole: "OWNER", canWrite: true });
  expect(await liveLsaProp()).toBe(false);
});
