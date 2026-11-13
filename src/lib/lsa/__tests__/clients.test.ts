/**
 * @jest-environment node
 */
jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: { clientAccount: { findMany: jest.fn() }, lsaAutomationConfig: { findMany: jest.fn(async () => []) } },
}));
jest.mock("@/lib/magnet/db", () => ({
  isMagnetConfigured: () => true,
  magnetQuery: jest.fn(async () => [{ lsa_customer_id: "111", inactive: false }, { lsa_customer_id: "222", inactive: false }]),
}));
jest.mock("@/lib/agencies/recipients", () => ({
  whiteLabelLsaCustomerIds: jest.fn(async () => new Set(["222", "333", "444"])),
}));

import prisma from "@/lib/prisma";
import { readyWhiteLabelLsaIds, whiteLabelLsaRows } from "../clients";
import { listActiveLsaCustomerIds, listLinkedLsaCustomerIds } from "../sync";

const findMany = prisma.clientAccount.findMany as jest.Mock;

function row(over: Record<string, unknown> = {}) {
  return {
    id: "c1",
    agencyId: "a1",
    magnetClientId: 5,
    businessName: "Example",
    status: "ACTIVE",
    lsaCustomerId: "333",
    agency: { features: ["tool:lsa"], connections: [{ id: "x" }] },
    ...over,
  };
}

beforeEach(() => jest.clearAllMocks());

describe("whiteLabelLsaRows", () => {
  it("is ready with an active client, the feature and a working login", async () => {
    findMany.mockResolvedValue([row()]);
    expect(await whiteLabelLsaRows()).toEqual([
      {
        agencyId: "a1",
        clientAccountId: "c1",
        magnetClientId: 5,
        businessName: "Example",
        lsaCustomerId: "333",
        active: true,
        hasFeature: true,
        ready: true,
      },
    ]);
  });

  it("gives one row per id in the field", async () => {
    findMany.mockResolvedValue([row({ lsaCustomerId: "1, 2" })]);
    expect((await whiteLabelLsaRows()).map((r) => r.lsaCustomerId)).toEqual(["1", "2"]);
  });

  it("isn't ready without the feature, a login, or an active client", async () => {
    findMany.mockResolvedValue([
      row({ agency: { features: [], connections: [{ id: "x" }] } }),
      row({ agency: { features: ["tool:lsa"], connections: [] } }),
      row({ status: "ARCHIVED" }),
    ]);
    expect((await whiteLabelLsaRows()).map((r) => r.ready)).toEqual([false, false, false]);
  });

  it("only counts a working Google Ads connection", async () => {
    findMany.mockResolvedValue([]);
    await whiteLabelLsaRows();
    expect(findMany.mock.calls[0][0].select.agency.select.connections.where).toEqual({
      service: "GOOGLE_ADS",
      status: "CONNECTED",
    });
  });
});

describe("listActiveLsaCustomerIds", () => {
  it("includes ready white-label clients even though analytics has no id, and leaves out the rest", async () => {
    findMany.mockResolvedValue([
      row({ lsaCustomerId: "333" }),
      row({ lsaCustomerId: "444", agency: { features: [], connections: [] } }),
    ]);
    expect([...(await listActiveLsaCustomerIds())].sort()).toEqual(["111", "333"]);
  });

  it("readyWhiteLabelLsaIds returns only ready ids", async () => {
    findMany.mockResolvedValue([
      row({ lsaCustomerId: "333" }),
      row({ lsaCustomerId: "444", status: "ARCHIVED" }),
    ]);
    expect([...(await readyWhiteLabelLsaIds())]).toEqual(["333"]);
  });
});

it("linked ids include white-label accounts, so their actions pass the gate", async () => {
  findMany.mockResolvedValue([row({ lsaCustomerId: "333" })]);
  expect(await listLinkedLsaCustomerIds()).toContain("333");
});
