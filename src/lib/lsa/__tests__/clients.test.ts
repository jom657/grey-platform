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
jest.mock("@/lib/platform/data-source-ids", () => ({ externalIdsByClient: jest.fn(async () => []) }));
jest.mock("@/lib/platform/client-login", () => ({ checkClientLogin: jest.fn() }));
jest.mock("@/lib/agencies/recipients", () => ({
  whiteLabelLsaCustomerIds: jest.fn(async () => new Set(["222", "333", "444"])),
}));

import prisma from "@/lib/prisma";
import { checkClientLogin } from "@/lib/platform/client-login";
import { externalIdsByClient } from "@/lib/platform/data-source-ids";
import { readyWhiteLabelLsaIds, whiteLabelLsaRows } from "../clients";
import { listActiveLsaCustomerIds, listLinkedLsaCustomerIds } from "../sync";

const findMany = prisma.clientAccount.findMany as jest.Mock;
const byClient = externalIdsByClient as jest.Mock;
const check = checkClientLogin as jest.Mock;

type Client = { id: string; status?: string; features?: string[]; ids: string[]; login?: boolean };

/** B3: ids from ClientDataSourceId, readiness from the resolver (checkClientLogin). */
function clients(list: Client[]) {
  byClient.mockResolvedValue(list.map((c) => ({ clientAccountId: c.id, agencyId: "a1", ids: c.ids })));
  findMany.mockResolvedValue(
    list.map((c) => ({
      id: c.id,
      magnetClientId: 5,
      businessName: "Example",
      status: c.status ?? "ACTIVE",
      agency: { kind: "WHITE_LABEL", features: c.features ?? ["tool:lsa"] },
    })),
  );
  check.mockImplementation(async (id: string) =>
    list.find((c) => c.id === id)?.login === false ? { ok: false, code: "not_connected" } : { ok: true, kind: "GREY" },
  );
}

beforeEach(() => jest.clearAllMocks());

describe("whiteLabelLsaRows", () => {
  it("is ready with an active client, the feature and a login the resolver finds", async () => {
    clients([{ id: "c1", ids: ["333"] }]);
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
    expect(check).toHaveBeenCalledWith("c1", "GOOGLE_ADS");
  });

  it("reads white-label clients' LSA ids from ClientDataSourceId", async () => {
    clients([]);
    await whiteLabelLsaRows();
    expect(byClient).toHaveBeenCalledWith("GOOGLE_ADS", { agency: { kind: "WHITE_LABEL" } });
    expect(findMany).not.toHaveBeenCalled();
  });

  it("gives one row per id", async () => {
    clients([{ id: "c1", ids: ["1", "2"] }]);
    expect((await whiteLabelLsaRows()).map((r) => r.lsaCustomerId)).toEqual(["1", "2"]);
  });

  it("isn't ready without the feature, a login, or an active client", async () => {
    clients([
      { id: "c1", ids: ["1"], features: [] },
      { id: "c2", ids: ["2"], login: false },
      { id: "c3", ids: ["3"], status: "ARCHIVED" },
    ]);
    expect((await whiteLabelLsaRows()).map((r) => r.ready)).toEqual([false, false, false]);
  });

  it("a failing login check reads as not ready (never crashes a tick)", async () => {
    clients([{ id: "c1", ids: ["1"] }]);
    check.mockRejectedValue(new Error("decrypt failed"));
    const spy = jest.spyOn(console, "error").mockImplementation(() => {});
    expect((await whiteLabelLsaRows())[0].ready).toBe(false);
    spy.mockRestore();
  });
});

describe("listActiveLsaCustomerIds", () => {
  it("includes ready white-label clients even though analytics has no id, and leaves out the rest", async () => {
    clients([
      { id: "c1", ids: ["333"] },
      { id: "c2", ids: ["444"], features: [], login: false },
    ]);
    expect([...(await listActiveLsaCustomerIds())].sort()).toEqual(["111", "333"]);
  });

  it("readyWhiteLabelLsaIds returns only ready ids", async () => {
    clients([
      { id: "c1", ids: ["333"] },
      { id: "c2", ids: ["444"], status: "ARCHIVED" },
    ]);
    expect([...(await readyWhiteLabelLsaIds())]).toEqual(["333"]);
  });
});

it("linked ids include white-label accounts, so their actions pass the gate", async () => {
  clients([{ id: "c1", ids: ["333"] }]);
  expect(await listLinkedLsaCustomerIds()).toContain("333");
});
