/**
 * @jest-environment node
 */
// The /analytics actions read the analytics store keyed on ClientAccount:
// the agency switcher limits the team's view, CLIENT users only ever get their
// own client on their agency's tenant login, and tool:analytics is enforced in
// loadStoreClients (read.test.ts).
jest.mock("next/cache", () => ({ revalidatePath: jest.fn() }));
jest.mock("@/lib/auth", () => ({ auth: jest.fn(async () => ({ user: { id: "u1" } })), portalAuth: jest.fn(async () => null) }));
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
// With an agency picked the team reads as "teamAgency": the client list comes from the
// agency's tenant path (loadPortalStoreClients), the store read on the team reader login.
const mockPortalClients = jest.fn();
jest.mock("@/lib/portal/analytics", () => ({
  loadPortalStoreClients: (...a: unknown[]) => mockPortalClients(...a),
}));
jest.mock("@/lib/analytics-store/read", () => {
  const actual = jest.requireActual("@/lib/analytics-store/read");
  return {
    ...actual,
    loadStoreClients: jest.fn(),
    loadStoreClientNames: jest.fn(),
    withStore: jest.fn(async (_access: unknown, fn: (q: unknown) => unknown) => fn({})),
    readKpis: jest.fn(async () => ({ spend: { current: 0 } })),
    readClientRows: jest.fn(async () => []),
    readDetailed: jest.fn(async () => ({})),
    readHealthInputs: jest.fn(async () => []),
  };
});

import {
  getAnalyticsOverview,
  getClientHealth,
  getClientLocalPresence,
  getDetailedOverview,
  getOverallAnalysis,
  listAnalyticsClientsForPicker,
} from "@/actions/analytics";
import { HOUSE_AGENCY_ID } from "@/lib/agencies/constants";
import { getAgencyScope, magnetClientFilter } from "@/lib/agencies/scope";
import {
  loadStoreClientNames,
  loadStoreClients,
  readDetailed,
  readHealthInputs,
  readKpis,
  withStore,
  type StoreClient,
} from "@/lib/analytics-store/read";
import prisma from "@/lib/prisma";

const scope = getAgencyScope as jest.Mock;
const load = loadStoreClients as jest.Mock;
const user = prisma.user.findUnique as jest.Mock;
const projects = prisma.project.findMany as jest.Mock;
const accounts = prisma.clientAccount.findMany as jest.Mock;

const client = (id: string, agencyId: string, agencyKey: number, extra: Partial<StoreClient> = {}): StoreClient => ({
  id,
  clientKey: agencyKey * 10,
  agencyId,
  agencyKey,
  businessName: id,
  website: null,
  status: "ACTIVE",
  lsaCustomerIds: [],
  sources: [],
  ...extra,
});
const magnet = client("ca_magnet", HOUSE_AGENCY_ID, 1);
const kogan = client("ca_kogan", "a1", 2);

/** The (agencyId, opts) loadPortalStoreClients was called with (call n). */
const portalCall = (n = 0) => mockPortalClients.mock.calls[n];
/** The where loadStoreClients was called with (call n). */
const whereOf = (n = 0) => load.mock.calls[n][0];
const idsPassed = (fn: unknown) => ((fn as jest.Mock).mock.calls[0][1] as StoreClient[]).map((c) => c.id);

beforeAll(() => {
  process.env.ANALYTICS_READER_URL = "postgres://reader@localhost/platform_test";
  process.env.ANALYTICS_TENANT_URL = "postgres://tenant@localhost/platform_test";
});

beforeEach(() => {
  jest.clearAllMocks();
  user.mockResolvedValue({ role: "ADMIN" });
  scope.mockResolvedValue(null);
  projects.mockResolvedValue([]);
  load.mockImplementation(async (where: { agencyId?: string; id?: string }) =>
    [magnet, kogan].filter((c) => (!where.agencyId || c.agencyId === where.agencyId) && (!where.id || c.id === where.id))
  );
  mockPortalClients.mockImplementation(async (agencyId: string, opts: { clientId?: string } = {}) =>
    [magnet, kogan].filter((c) => c.agencyId === agencyId && (!opts.clientId || c.id === opts.clientId))
  );
  (loadStoreClientNames as jest.Mock).mockImplementation(async (where: { agencyId?: string }) =>
    [magnet, kogan].filter((c) => !where.agencyId || c.agencyId === where.agencyId).map((c) => ({ id: c.id, businessName: c.businessName }))
  );
});

describe("magnetClientFilter (legacy, still used outside the Analytics pages)", () => {
  beforeEach(() =>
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
    })
  );

  it("has no limit on All agencies", async () => {
    expect(await magnetClientFilter(null)).toBeNull();
  });

  it("keeps only a white-label agency's own clients", async () => {
    const f = await magnetClientFilter("a1");
    expect([1, 2, 3].filter((id) => f!(id))).toEqual([2]);
  });
});

describe("All agencies", () => {
  it("covers every active client, on the team reader login", async () => {
    await getAnalyticsOverview();
    expect(whereOf()).toEqual({ status: "ACTIVE" });
    expect(idsPassed(readKpis)).toEqual(["ca_magnet", "ca_kogan"]);
    expect((withStore as jest.Mock).mock.calls[0][0]).toEqual({ kind: "team" });
  });
});

describe("a white-label agency", () => {
  beforeEach(() => scope.mockResolvedValue("a1"));

  it("scopes the overview, through the agency's tenant client list, on the team reader login", async () => {
    const r = await getAnalyticsOverview();
    expect(portalCall()).toEqual(["a1", { activeOnly: true }]);
    expect(load).not.toHaveBeenCalled();
    expect(idsPassed(readKpis)).toEqual(["ca_kogan"]);
    expect((withStore as jest.Mock).mock.calls[0][0]).toEqual({ kind: "team" });
    expect(r.agencyEmpty).toBeFalsy();
  });

  it("scopes the platform tabs, the analysis and the health scores", async () => {
    await getDetailedOverview();
    expect(idsPassed(readDetailed)).toEqual(["ca_kogan"]);
    (readHealthInputs as jest.Mock).mockClear();
    await getOverallAnalysis();
    expect(idsPassed(readHealthInputs)).toEqual(["ca_kogan"]);
    (readHealthInputs as jest.Mock).mockClear();
    await getClientHealth();
    expect(idsPassed(readHealthInputs)).toEqual(["ca_kogan"]);
  });

  it("scopes the client picker", async () => {
    const options = await listAnalyticsClientsForPicker();
    expect(options.map((o) => o.id)).toEqual(["ca_kogan"]);
  });

  it("won't open another agency's client from a stale link: the agency's overview instead", async () => {
    await getAnalyticsOverview("30d", undefined, "ca_magnet");
    expect(portalCall()).toEqual(["a1", { clientId: "ca_magnet" }]);
    expect(idsPassed(readKpis)).toEqual(["ca_kogan"]);
  });

  it("opens its own client by ClientAccount id, archived or not", async () => {
    await getAnalyticsOverview("30d", undefined, "ca_kogan");
    expect(portalCall()).toEqual(["a1", { clientId: "ca_kogan" }]);
    expect(idsPassed(readKpis)).toEqual(["ca_kogan"]);
  });
});

describe("an agency with no analytics clients", () => {
  beforeEach(() => {
    scope.mockResolvedValue("a2");
    load.mockResolvedValue([]);
    mockPortalClients.mockResolvedValue([]);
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
    for (const fn of [readKpis, readDetailed, readHealthInputs]) expect(fn).not.toHaveBeenCalled();
  });
});

describe("a client user", () => {
  beforeEach(() => user.mockResolvedValue({ role: "CLIENT" }));

  it("with no client gets no numbers", async () => {
    const overview = await getAnalyticsOverview();
    expect(overview.clients).toEqual([]);
    expect(overview.kpis.spend.current).toBe(0);
    await getDetailedOverview();
    expect(readKpis).not.toHaveBeenCalled();
    expect(readDetailed).not.toHaveBeenCalled();
  });

  it("only ever gets their own client, read on their agency's tenant login", async () => {
    projects.mockResolvedValue([{ clientAccountId: "ca_kogan" }]);
    await getAnalyticsOverview("30d", undefined, "ca_magnet");
    expect(whereOf()).toEqual({ id: "ca_kogan" });
    expect(idsPassed(readKpis)).toEqual(["ca_kogan"]);
    expect((withStore as jest.Mock).mock.calls[0][0]).toEqual({ kind: "tenant", agencyKey: 2 });
  });

  it("gets no portfolio analysis or health", async () => {
    projects.mockResolvedValue([{ clientAccountId: "ca_kogan" }]);
    const [overall, health] = await Promise.all([getOverallAnalysis(), getClientHealth()]);
    expect(overall.analysis.clientsEvaluated).toBe(0);
    expect(health.health.rows).toEqual([]);
    expect(readHealthInputs).not.toHaveBeenCalled();
  });

  it("can't read another client's connections", async () => {
    projects.mockResolvedValue([{ clientAccountId: "ca_kogan" }]);
    await expect(getClientLocalPresence("ca_magnet")).rejects.toThrow(/Forbidden/);
  });
});

describe("Magnet is a regular agency", () => {
  it("sees only the clients whose ClientAccount is Magnet's", async () => {
    scope.mockResolvedValue(HOUSE_AGENCY_ID);
    await getAnalyticsOverview();
    expect(portalCall()).toEqual([HOUSE_AGENCY_ID, { activeOnly: true }]);
    expect(idsPassed(readKpis)).toEqual(["ca_magnet"]);
  });

  it("not connected sources stay not connected for every client", async () => {
    load.mockResolvedValueOnce([
      client("ca_magnet", HOUSE_AGENCY_ID, 1, {
        sources: [{ sourceId: 1, kind: "GOOGLE_GSC", externalId: "sc-domain:a.example", label: null }],
      }),
    ]);
    const p = await getClientLocalPresence("ca_magnet");
    expect(p.links).toMatchObject({ gsc: true, ga: false, fb: false, gbp: false, googleAds: false, ghl: false });
  });
});
