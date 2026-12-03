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
// Modules that open BullMQ queues on import (Redis isn't running in unit tests).
jest.mock("@/lib/agents/queue", () => ({ docIngestionQueue: {}, skillRunQueue: {}, memoryQueue: {}, getRedisConnection: jest.fn() }));
jest.mock("@/lib/crm/queue", () => ({ crmWebhookQueue: {} }));
jest.mock("@/lib/email-replies/queue", () => ({ EMAIL_REPLY_QUEUE: "email-reply", emailReplyQueue: {}, enqueueDraft: jest.fn() }));
jest.mock("@/lib/provisioning/queue", () => ({ provisioningQueue: {}, enqueueProvisioning: jest.fn() }));
jest.mock("@/lib/vault/queue", () => ({ vaultQueue: {}, enqueueVaultCollection: jest.fn() }));
jest.mock("@/lib/analytics-store/read", () => ({
  ...jest.requireActual("@/lib/analytics-store/read"),
  loadStoreClients: jest.fn(),
  withStore: jest.fn(async (_a: unknown, fn: (q: unknown) => unknown) => fn({})),
  readKpis: jest.fn(async () => ({})),
  readHealthInputs: jest.fn(async () => []),
}));

import type { ReactElement } from "react";
import { getHomeAnalyticsKpis } from "@/actions/analytics";
import DashboardPage from "@/app/(dashboard)/dashboard/page";
import { HOUSE_AGENCY_ID } from "@/lib/agencies/constants";
import { getAgencyScope, magnetClientFilter } from "@/lib/agencies/scope";
import { loadStoreClients, readKpis } from "@/lib/analytics-store/read";
import prisma from "@/lib/prisma";

const db = prisma as unknown as Record<string, Record<string, jest.Mock>>;
const scope = getAgencyScope as jest.Mock;
const inAgency = magnetClientFilter as jest.Mock;
const load = loadStoreClients as jest.Mock;
const kpiClients = () => (readKpis as jest.Mock).mock.calls[0][1].map((c: { id: string }) => c.id);
const CLIENTS = [
  { id: "ca_house", agencyId: HOUSE_AGENCY_ID, agencyKey: 1, sources: [], lsaCustomerIds: [] },
  { id: "ca_kogan", agencyId: "a1", agencyKey: 2, sources: [], lsaCustomerIds: [] },
];

async function loadHome(): Promise<ReactElement | void> {
  // The queries all run before the page renders; the numbers aren't what's under test.
  return DashboardPage().catch(() => undefined) as Promise<ReactElement | void>;
}

beforeEach(() => {
  jest.clearAllMocks();
  db.user.findUnique.mockResolvedValue({ role: "MEMBER" });
  scope.mockResolvedValue(null);
  inAgency.mockResolvedValue(null);
  process.env.ANALYTICS_READER_URL = "postgres://r@localhost/platform_test";
  process.env.ANALYTICS_TENANT_URL = "postgres://t@localhost/platform_test";
  load.mockImplementation(async (where: { agencyId?: string }) =>
    CLIENTS.filter((c) => !where.agencyId || c.agencyId === where.agencyId)
  );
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
    const expected = { status: { not: "COMPLETED" }, agencyId: "a1" };
    for (const call of [...db.task.count.mock.calls, ...db.task.findMany.mock.calls]) {
      expect(call[0].where.project).toEqual(expected);
    }
    expect(db.project.count.mock.calls[0][0].where.AND).toEqual([{ agencyId: "a1" }]);
  });

  it("keep the member's own projects on Magnet, whose filter also uses OR", async () => {
    scope.mockResolvedValue(HOUSE_AGENCY_ID);
    await loadHome();
    const where = db.project.count.mock.calls[0][0].where;
    expect(where.OR).toEqual([{ ownerId: "u1" }, { members: { some: { id: "u1" } } }]);
    expect(where.AND).toEqual([
      { agencyId: HOUSE_AGENCY_ID },
    ]);
  });
});

describe("Home analytics", () => {
  it("covers every client on All agencies", async () => {
    const r = await getHomeAnalyticsKpis();
    expect(r.scope).toBe("global");
    expect(kpiClients()).toEqual(["ca_house", "ca_kogan"]);
  });

  it("covers only the agency's clients", async () => {
    scope.mockResolvedValue("a1");
    const r = await getHomeAnalyticsKpis();
    expect(r.scope).toBe("global");
    expect(load.mock.calls[0][0]).toEqual({ agencyId: "a1", status: "ACTIVE" });
    expect(kpiClients()).toEqual(["ca_kogan"]);
  });

  it("is empty when none of the agency's clients have analytics", async () => {
    scope.mockResolvedValue("a2");
    const r = await getHomeAnalyticsKpis();
    expect(r.scope).toBe("agency-empty");
    expect(readKpis).not.toHaveBeenCalled();
  });
});
