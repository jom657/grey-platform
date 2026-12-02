/**
 * @jest-environment node
 */
import type { ReactElement, ReactNode } from "react";

jest.mock("next/navigation", () => ({ redirect: jest.fn(), useRouter: jest.fn() }));
jest.mock("@/lib/auth", () => ({ auth: jest.fn(async () => ({ user: { id: "u1", name: "Sam" } })) }));
jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: {
    user: { findUnique: jest.fn() },
    task: { count: jest.fn(async () => 0), findMany: jest.fn(async () => []) },
    project: {
      count: jest.fn(async () => 0),
      findMany: jest.fn(async () => []),
      groupBy: jest.fn(async () => []),
    },
  },
}));
jest.mock("@/lib/agencies/scope", () => ({
  getAgencyScope: jest.fn(async () => "a1"),
  projectScopeWhere: jest.fn(() => ({})),
}));
jest.mock("@/lib/agencies/features", () => ({ scopeIsWhiteLabel: jest.fn() }));
jest.mock("@/actions/onboarding", () => ({ getClientOnboardingBanners: jest.fn(async () => []) }));
jest.mock("@/actions/client-home", () => ({ getClientProjectsLite: jest.fn(async () => []) }));
jest.mock("@/components/dashboard/ClientRequestLauncher", () => ({ ClientRequestLauncher: () => null }));
jest.mock("@/components/tour/TourLaunchBadge", () => ({ TourLaunchBadge: () => null }));
jest.mock("@/components/analytics/LeadsSparkline", () => ({ LeadsSparkline: () => null }));
jest.mock("@/components/dashboard/company-pulse", () => ({ CompanyPulse: () => null }));
const mockGetPulse = jest.fn(async () => ({ totalOverdue: 0 }));
jest.mock("@/lib/dashboard/pulse", () => ({ getPulse: (...a: unknown[]) => (mockGetPulse as (...x: unknown[]) => unknown)(...a) }));
jest.mock("@/actions/analytics", () => {
  const metric = { current: 0, prior: 0, deltaPct: null, fb: 0, google: 0, ghlForms: 0, lsa: 0 };
  return {
    getHomeAnalyticsKpis: jest.fn(async () => ({
      scope: "agency-empty",
      configured: true,
      windowLabel: "Last 30 days",
      kpis: {
        spend: metric,
        leads: metric,
        calls: metric,
        gscClicks: metric,
        gscImpressions: metric,
        sessions: metric,
        leadsByDay: [],
      },
    })),
  };
});

import DashboardPage from "@/app/(dashboard)/dashboard/page";
import { CompanyPulse } from "@/components/dashboard/company-pulse";
import { scopeIsWhiteLabel } from "@/lib/agencies/features";
import prisma from "@/lib/prisma";

const whiteLabel = scopeIsWhiteLabel as jest.Mock;
const findUser = prisma.user.findUnique as jest.Mock;
const taskFindMany = prisma.task.findMany as jest.Mock;

/** Walks the returned tree without rendering it. */
function contains(node: ReactNode, match: (el: ReactElement<{ children?: ReactNode }>) => boolean): boolean {
  if (Array.isArray(node)) return node.some((n) => contains(n, match));
  if (!node || typeof node !== "object" || !("props" in node)) return false;
  const el = node as ReactElement<{ children?: ReactNode }>;
  return match(el) || contains(el.props.children, match);
}
const hasTaskSummary = (tree: ReactNode) =>
  contains(tree, (el) => (el.props as Record<string, unknown>)["data-tour"] === "dash-snapshot");
const hasPulse = (tree: ReactNode) => contains(tree, (el) => el.type === CompanyPulse);

beforeEach(() => {
  jest.clearAllMocks();
  findUser.mockResolvedValue({ role: "ADMIN" });
});

describe("Home on a white-label agency", () => {
  beforeEach(() => whiteLabel.mockResolvedValue(true));

  it("leaves out the project and task summary", async () => {
    expect(hasTaskSummary(await DashboardPage())).toBe(false);
  });

  it("leaves out the company pulse and doesn't load it", async () => {
    const tree = await DashboardPage();
    expect(hasPulse(tree)).toBe(false);
    expect(prisma.project.groupBy).not.toHaveBeenCalled();
    expect(taskFindMany.mock.calls.every(([q]) => q.where.OR)).toBe(true);
  });
});

describe("Home on Magnet or all agencies", () => {
  beforeEach(() => whiteLabel.mockResolvedValue(false));

  it("keeps the project and task summary", async () => {
    expect(hasTaskSummary(await DashboardPage())).toBe(true);
  });

  it("keeps the company pulse", async () => {
    expect(hasPulse(await DashboardPage())).toBe(true);
  });
});
