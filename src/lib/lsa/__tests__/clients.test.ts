/**
 * @jest-environment node
 */
// Every agency's LSA accounts (Magnet is a regular agency) come from
// ClientDataSourceId; readiness = active + tool:lsa + the resolver finds a login.
// The magnet DB is never read.
jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: { clientAccount: { findMany: jest.fn() }, lsaAutomationConfig: { findMany: jest.fn(async () => []) } },
}));
jest.mock("@/lib/magnet/db", () => ({
  isMagnetConfigured: () => true,
  magnetQuery: jest.fn(async () => [{ lsa_customer_id: "111", inactive: false }]),
}));
jest.mock("@/lib/platform/data-source-ids", () => ({ externalIdsByClient: jest.fn(async () => []), externalIdRow: jest.fn() }));
jest.mock("@/lib/platform/client-login", () => ({ checkClientLogins: jest.fn() }));

import prisma from "@/lib/prisma";
import { magnetQuery } from "@/lib/magnet/db";
import { checkClientLogins } from "@/lib/platform/client-login";
import { externalIdRow, externalIdsByClient } from "@/lib/platform/data-source-ids";
import { lsaClientRowFor, lsaClientRows, readyLsaCustomerIds } from "../clients";
import { listActiveLsaCustomerIds, listLinkedLsaCustomerIds } from "../sync";

const findMany = prisma.clientAccount.findMany as jest.Mock;
const byClient = externalIdsByClient as jest.Mock;
const check = checkClientLogins as jest.Mock;
const idRow = externalIdRow as jest.Mock;

type Client = {
  id: string;
  agencyId?: string;
  kind?: string;
  status?: string;
  features?: string[];
  ids: string[];
  login?: boolean;
  loginKind?: "CLIENT" | "AGENCY" | "GREY";
  links?: Record<string, string | null>;
};

function clients(list: Client[]) {
  byClient.mockResolvedValue(
    list.map((c) => ({ clientAccountId: c.id, agencyId: c.agencyId ?? "a1", ids: c.ids, linkStatus: c.links ?? {} })),
  );
  idRow.mockImplementation(async (_service: string, raw: string) => {
    const id = raw.replace(/\D/g, "");
    const c = list.find((x) => x.ids.includes(id));
    return c ? { clientAccountId: c.id, agencyId: c.agencyId ?? "a1", externalId: id, linkStatus: c.links?.[id] ?? null } : null;
  });
  findMany.mockImplementation(async ({ where }: { where: { id: { in: string[] } } }) =>
    list.filter((c) => where.id.in.includes(c.id)).map((c) => ({
      id: c.id,
      businessName: `Biz ${c.id}`,
      status: c.status ?? "ACTIVE",
      agency: { kind: c.kind ?? "WHITE_LABEL", features: c.features ?? ["tool:lsa"] },
      project: { id: `p_${c.id}`, name: `Project ${c.id}` },
    })),
  );
  // One batched call: a Map of results for the candidate clients.
  check.mockImplementation(async (ids: string[]) => {
    const m = new Map();
    for (const id of ids) {
      const c = list.find((x) => x.id === id);
      m.set(id, c?.login === false ? { ok: false, code: "not_connected" } : { ok: true, kind: c?.loginKind ?? "AGENCY" });
    }
    return m;
  });
}

beforeEach(() => jest.clearAllMocks());

describe("lsaClientRows", () => {
  it("is ready with an active client, the feature and a login the resolver finds", async () => {
    clients([{ id: "c1", ids: ["333"] }]);
    expect(await lsaClientRows()).toEqual([
      {
        agencyId: "a1",
        clientAccountId: "c1",
        businessName: "Biz c1",
        projectId: "p_c1",
        projectName: "Project c1",
        lsaCustomerId: "333",
        active: true,
        hasFeature: true,
        loginKind: "AGENCY",
        linkStatus: null,
        ready: true,
      },
    ]);
    expect(check).toHaveBeenCalledWith(["c1"], "GOOGLE_ADS");
  });

  it("reads every agency's LSA ids from ClientDataSourceId (no white-label filter, no magnet DB)", async () => {
    clients([]);
    await lsaClientRows();
    expect(byClient).toHaveBeenCalledWith("GOOGLE_ADS");
    expect(findMany).not.toHaveBeenCalled();
    expect(magnetQuery).not.toHaveBeenCalled();
  });

  it("lists Magnet's client like any agency's (tool:lsa stored, like any agency)", async () => {
    clients([
      { id: "c_magnet", agencyId: "agency_magnet", kind: "HOUSE", features: ["tool:lsa"], ids: ["111"] },
      { id: "c_b", agencyId: "agency_b", ids: ["222"] },
    ]);
    expect((await lsaClientRows()).map((r) => [r.lsaCustomerId, r.agencyId, r.ready])).toEqual([
      ["111", "agency_magnet", true],
      ["222", "agency_b", true],
    ]);
  });

  it("gives one row per id", async () => {
    clients([{ id: "c1", ids: ["1", "2"] }]);
    expect((await lsaClientRows()).map((r) => r.lsaCustomerId)).toEqual(["1", "2"]);
  });

  it("isn't ready without the feature, a login, or an active client", async () => {
    clients([
      { id: "c1", ids: ["1"], features: [] },
      { id: "c2", ids: ["2"], login: false },
      { id: "c3", ids: ["3"], status: "ARCHIVED" },
    ]);
    expect((await lsaClientRows()).map((r) => r.ready)).toEqual([false, false, false]);
  });

  it("a failing login check reads as not ready (never crashes a tick)", async () => {
    clients([{ id: "c1", ids: ["1"] }]);
    check.mockRejectedValue(new Error("decrypt failed"));
    const spy = jest.spyOn(console, "error").mockImplementation(() => {});
    expect((await lsaClientRows())[0].ready).toBe(false);
    spy.mockRestore();
  });

  it("lsaClientRowFor compares digits and looks up that one id, not every client", async () => {
    clients([
      { id: "c1", ids: ["4393510294"] },
      { id: "c2", ids: ["5"] },
    ]);
    expect((await lsaClientRowFor("439-351-0294"))?.clientAccountId).toBe("c1");
    expect(idRow).toHaveBeenCalledWith("GOOGLE_ADS", "439-351-0294");
    expect(byClient).not.toHaveBeenCalled();
    expect(findMany.mock.calls[0][0].where).toEqual({ id: { in: ["c1"] } });
    expect(check).toHaveBeenCalledWith(["c1"], "GOOGLE_ADS");
    expect(await lsaClientRowFor("1")).toBeUndefined();
  });

  it("checks every client's login in one batched call (no per-client walk)", async () => {
    clients([
      { id: "c1", ids: ["1"] },
      { id: "c2", ids: ["2"] },
      { id: "c3", ids: ["3"], status: "ARCHIVED" },
      { id: "c4", ids: ["4"], features: [] },
    ]);
    await lsaClientRows();
    expect(check).toHaveBeenCalledTimes(1);
    // Only clients that could run are checked.
    expect(check).toHaveBeenCalledWith(["c1", "c2"], "GOOGLE_ADS");
    expect(findMany).toHaveBeenCalledTimes(1);
  });

  it("a grey-manager id is ready only once its link is ACTIVE; an own login needs no link", async () => {
    clients([
      { id: "g", ids: ["10", "11", "12"], loginKind: "GREY", links: { "10": "PENDING", "11": "ACTIVE", "12": null } },
      { id: "o", ids: ["20"], loginKind: "AGENCY", links: { "20": "PENDING" } },
    ]);
    const ready = Object.fromEntries((await lsaClientRows()).map((r) => [r.lsaCustomerId, r.ready]));
    expect(ready).toEqual({ "10": false, "11": true, "12": false, "20": true });
    expect([...(await readyLsaCustomerIds())].sort()).toEqual(["11", "20"]);
  });
});

describe("listActiveLsaCustomerIds", () => {
  it("is every agency's ready ids, and nothing from the magnet DB", async () => {
    clients([
      { id: "c_magnet", agencyId: "agency_magnet", kind: "HOUSE", ids: ["111"] },
      { id: "c1", ids: ["333"] },
      { id: "c2", ids: ["444"], features: [], login: false },
    ]);
    expect([...(await listActiveLsaCustomerIds())].sort()).toEqual(["111", "333"]);
    expect(magnetQuery).not.toHaveBeenCalled();
  });

  it("readyLsaCustomerIds returns only ready ids", async () => {
    clients([
      { id: "c1", ids: ["333"] },
      { id: "c2", ids: ["444"], status: "ARCHIVED" },
    ]);
    expect([...(await readyLsaCustomerIds())]).toEqual(["333"]);
  });
});

it("linked ids are every client's whose agency has the tool, active or not", async () => {
  clients([
    { id: "c1", ids: ["333"], status: "ARCHIVED" },
    { id: "c2", ids: ["444"], features: [] },
  ]);
  expect([...(await listLinkedLsaCustomerIds())]).toEqual(["333"]);
});
