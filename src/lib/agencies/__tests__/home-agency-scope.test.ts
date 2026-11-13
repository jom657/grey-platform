/**
 * @jest-environment node
 */
jest.mock("next/cache", () => ({ revalidatePath: jest.fn() }));
jest.mock("next/navigation", () => ({ redirect: jest.fn(), useRouter: jest.fn() }));
jest.mock("@/lib/auth", () => ({ auth: jest.fn(async () => ({ user: { id: "u1" } })) }));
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
  ...jest.requireActual("@/lib/agencies/scope"),
  getAgencyScope: jest.fn(),
  magnetClientFilter: jest.fn(),
}));
jest.mock("@/lib/agencies/features", () => ({ scopeIsWhiteLabel: jest.fn(async () => false) }));
jest.mock("@/lib/magnet/db", () => ({
  isMagnetConfigured: () => true,
  magnetQuery: jest.fn(),
  magnetExecute: jest.fn(),
}));
jest.mock("@/lib/magnet/queries", () => ({
  ...jest.requireActual("@/lib/magnet/queries"),
  listMagnetClients: jest.fn(async () => [
    { id: 1, business_name: "House", client_status: true },
    { id: 2, business_name: "Kogan client", client_status: true },
  ]),
  computeKpis: jest.fn(async () => ({})),
}));
jest.mock("@/lib/magnet/mapping", () => ({
  buildProjectLookup: jest.fn(async () => new Map()),
  resolveMagnetClient: jest.fn(),
  setProjectMagnetClient: jest.fn(),
}));
jest.mock("@/lib/magnet/analysis", () => ({
  ...jest.requireActual("@/lib/magnet/analysis"),
  computeOverallAnalysis: jest.fn(async () => ({ bullets: [] })),
}));

import type { ReactElement } from "react";
import { getHomeAnalyticsKpis } from "@/actions/analytics";
import DashboardPage from "@/app/(dashboard)/dashboard/page";
import { HOUSE_AGENCY_ID } from "@/lib/agencies/constants";
import { getAgencyScope, magnetClientFilter } from "@/lib/agencies/scope";
import { computeKpis } from "@/lib/magnet/queries";
import prisma from "@/lib/prisma";

const db = prisma as unknown as Record<string, Record<string, jest.Mock>>;
const scope = getAgencyScope as jest.Mock;
const inAgency = magnetClientFilter as jest.Mock;
const kpiClients = () => (computeKpis as jest.Mock).mock.calls[0][0].map((c: { id: number }) => c.id);

async function loadHome(): Promise<ReactElement | void> {
  // The queries all run before the page renders; the numbers aren't what's under test.
  return DashboardPage().catch(() => undefined) as Promise<ReactElement | void>;
}

beforeEach(() => {
  jest.clearAllMocks();
  db.user.findUnique.mockResolvedValue({ role: "MEMBER" });
  scope.mockResolvedValue(null);
  inAgency.mockResolvedValue(null);
});

describe("Home tasks and projects", () => {
  it("are unfiltered on All agencies", async () => {
    await loadHome();
    expect(db.task.count.mock.calls[0][0].where.project).toEqual({ status: { not: "COMPLETED" } });
    expect(db.project.count.mock.calls[0][0].where.AND).toEqual([{}]);
  });

  it("follow a white-label agency", async () => {
    scope.mockResolvedValue("a1");
    await loadHome();
    const expected = { status: { not: "COMPLETED" }, clientAccount: { agencyId: "a1" } };
    for (const call of [...db.task.count.mock.calls, ...db.task.findMany.mock.calls]) {
      expect(call[0].where.project).toEqual(expected);
    }
    expect(db.project.count.mock.calls[0][0].where.AND).toEqual([{ clientAccount: { agencyId: "a1" } }]);
  });

  it("keep the member's own projects on Magnet, whose filter also uses OR", async () => {
    scope.mockResolvedValue(HOUSE_AGENCY_ID);
    await loadHome();
    const where = db.project.count.mock.calls[0][0].where;
    expect(where.OR).toEqual([{ ownerId: "u1" }, { members: { some: { id: "u1" } } }]);
    expect(where.AND).toEqual([
      { OR: [{ clientAccount: { agencyId: HOUSE_AGENCY_ID } }, { clientAccountId: null }] },
    ]);
  });
});

describe("Home analytics", () => {
  it("covers every client on All agencies", async () => {
    const r = await getHomeAnalyticsKpis();
    expect(r.scope).toBe("global");
    expect(kpiClients()).toEqual([1, 2]);
  });

  it("covers only the agency's clients", async () => {
    scope.mockResolvedValue("a1");
    inAgency.mockResolvedValue((id: number) => id === 2);
    const r = await getHomeAnalyticsKpis();
    expect(r.scope).toBe("global");
    expect(kpiClients()).toEqual([2]);
  });

  it("is empty when none of the agency's clients have analytics", async () => {
    scope.mockResolvedValue("a1");
    inAgency.mockResolvedValue(() => false);
    const r = await getHomeAnalyticsKpis();
    expect(r.scope).toBe("agency-empty");
    expect(computeKpis).not.toHaveBeenCalled();
  });
});
