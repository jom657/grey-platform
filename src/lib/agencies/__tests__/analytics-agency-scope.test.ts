/**
 * @jest-environment node
 */
jest.mock("next/cache", () => ({ revalidatePath: jest.fn() }));
jest.mock("@/lib/auth", () => ({ auth: jest.fn(async () => ({ user: { id: "u1" } })) }));
jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: {
    user: { findUnique: jest.fn(async () => ({ role: "ADMIN" })) },
    clientAccount: { findMany: jest.fn() },
    project: { findMany: jest.fn(async () => []) },
  },
}));
jest.mock("@/lib/agencies/scope", () => ({
  ...jest.requireActual("@/lib/agencies/scope"),
  getAgencyScope: jest.fn(),
}));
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
    { id: 3, business_name: "No client account", client_status: true },
    { id: 4, business_name: "Cancelled", client_status: false },
  ]),
  computeKpis: jest.fn(async () => ({ marker: "computed" })),
  computeClientRows: jest.fn(async () => []),
}));
jest.mock("@/lib/magnet/mapping", () => ({
  buildProjectLookup: jest.fn(async () => new Map()),
  resolveMagnetClient: jest.fn(),
  setProjectMagnetClient: jest.fn(),
}));
jest.mock("@/lib/magnet/detailed-queries", () => ({
  ...jest.requireActual("@/lib/magnet/detailed-queries"),
  computeDetailedAnalytics: jest.fn(async () => ({})),
}));
jest.mock("@/lib/magnet/analysis", () => ({
  ...jest.requireActual("@/lib/magnet/analysis"),
  computeOverallAnalysis: jest.fn(async () => ({ bullets: [] })),
}));
jest.mock("@/lib/magnet/health-score", () => ({
  ...jest.requireActual("@/lib/magnet/health-score"),
  computeClientHealth: jest.fn(async () => ({ rows: [] })),
}));

import {
  getAnalyticsOverview,
  getClientHealth,
  getDetailedOverview,
  getOverallAnalysis,
  listMagnetClientsForPicker,
} from "@/actions/analytics";
import { HOUSE_AGENCY_ID } from "@/lib/agencies/constants";
import { getAgencyScope, magnetClientFilter } from "@/lib/agencies/scope";
import { computeOverallAnalysis } from "@/lib/magnet/analysis";
import { computeDetailedAnalytics } from "@/lib/magnet/detailed-queries";
import { computeClientHealth } from "@/lib/magnet/health-score";
import { computeKpis } from "@/lib/magnet/queries";
import prisma from "@/lib/prisma";

const scope = getAgencyScope as jest.Mock;
const accounts = prisma.clientAccount.findMany as jest.Mock;
const user = prisma.user.findUnique as jest.Mock;
const ids = (fn: unknown) =>
  (fn as jest.Mock).mock.calls[0][0].map((c: { id: number }) => c.id);

beforeEach(() => {
  jest.clearAllMocks();
  user.mockResolvedValue({ role: "ADMIN" });
  scope.mockResolvedValue(null);
  // Client 1 is Magnet's, client 2 is agency a1's, client 3 has no account.
  accounts.mockImplementation(async ({ where }: { where: { agencyId: unknown } }) => {
    const rows = [
      { agencyId: HOUSE_AGENCY_ID, magnetClientId: 1 },
      { agencyId: "a1", magnetClientId: 2 },
    ];
    const match =
      typeof where.agencyId === "string"
        ? rows.filter((r) => r.agencyId === where.agencyId)
        : rows.filter((r) => r.agencyId !== (where.agencyId as { not: string }).not);
    return match.map((r) => ({ magnetClientId: r.magnetClientId }));
  });
});

describe("magnetClientFilter", () => {
  it("has no limit on All agencies", async () => {
    expect(await magnetClientFilter(null)).toBeNull();
  });

  it("keeps only a white-label agency's own clients", async () => {
    const f = await magnetClientFilter("a1");
    expect([1, 2, 3].filter((id) => f!(id))).toEqual([2]);
  });

  it("gives Magnet everything no white-label agency has claimed", async () => {
    const f = await magnetClientFilter(HOUSE_AGENCY_ID);
    expect([1, 2, 3].filter((id) => f!(id))).toEqual([1, 3]);
  });
});

describe("All agencies", () => {
  it("covers every active client", async () => {
    await getAnalyticsOverview();
    expect(ids(computeKpis)).toEqual([1, 2, 3]);
  });
});

describe("a white-label agency", () => {
  beforeEach(() => scope.mockResolvedValue("a1"));

  it("scopes the overview", async () => {
    const r = await getAnalyticsOverview();
    expect(ids(computeKpis)).toEqual([2]);
    expect(r.agencyEmpty).toBeFalsy();
  });

  it("scopes the platform tabs", async () => {
    await getDetailedOverview();
    expect(ids(computeDetailedAnalytics)).toEqual([2]);
  });

  it("scopes the analysis", async () => {
    await getOverallAnalysis();
    expect(ids(computeOverallAnalysis)).toEqual([2]);
  });

  it("scopes the health scores", async () => {
    await getClientHealth();
    expect(ids(computeClientHealth)).toEqual([2]);
  });

  it("scopes the client picker", async () => {
    const options = await listMagnetClientsForPicker();
    expect(options.map((o) => o.id)).toEqual([2]);
  });

  it("won't open another agency's client from a stale link", async () => {
    const r = await getAnalyticsOverview("30d", undefined, 1);
    expect(r.agencyEmpty).toBe(true);
    expect(computeKpis).not.toHaveBeenCalled();
  });

  it("opens its own client, even a cancelled one", async () => {
    accounts.mockResolvedValue([{ magnetClientId: 4 }]);
    await getAnalyticsOverview("30d", undefined, 4);
    expect(ids(computeKpis)).toEqual([4]);
  });
});

describe("an agency with no linked clients", () => {
  beforeEach(() => {
    scope.mockResolvedValue("a2");
    accounts.mockResolvedValue([]);
  });

  it("returns nothing from any of the portfolio queries", async () => {
    const [overview, detailed, overall, health] = await Promise.all([
      getAnalyticsOverview(),
      getDetailedOverview(),
      getOverallAnalysis(),
      getClientHealth(),
    ]);
    expect(overview.agencyEmpty).toBe(true);
    expect(overview.clients).toEqual([]);
    expect(detailed.configured).toBe(true);
    expect(overall.analysis.clientsEvaluated).toBe(0);
    expect(health.configured).toBe(true);
    for (const fn of [computeKpis, computeDetailedAnalytics, computeOverallAnalysis, computeClientHealth]) {
      expect(fn).not.toHaveBeenCalled();
    }
  });
});

describe("a client user", () => {
  const projects = prisma.project.findMany as jest.Mock;

  beforeEach(() => user.mockResolvedValue({ role: "CLIENT" }));
  afterEach(() => projects.mockResolvedValue([]));

  it("with no linked analytics client gets no portfolio numbers", async () => {
    projects.mockResolvedValue([]);
    const overview = await getAnalyticsOverview();
    expect(overview.clients).toEqual([]);
    expect(overview.kpis.spend.current).toBe(0);
    expect(computeKpis).not.toHaveBeenCalled();
  });

  it("with no linked analytics client gets no platform data", async () => {
    projects.mockResolvedValue([]);
    await getDetailedOverview();
    expect(computeDetailedAnalytics).not.toHaveBeenCalled();
  });

  it("with a link only ever gets their own client", async () => {
    projects.mockResolvedValue([{ magnetClientId: 1 }]);
    await getAnalyticsOverview("30d", undefined, 2);
    expect(ids(computeKpis)).toEqual([1]);
  });
});

describe("Magnet", () => {
  it("keeps analytics clients with no client account", async () => {
    scope.mockResolvedValue(HOUSE_AGENCY_ID);
    await getAnalyticsOverview();
    expect(ids(computeKpis)).toEqual([1, 3]);
  });
});
