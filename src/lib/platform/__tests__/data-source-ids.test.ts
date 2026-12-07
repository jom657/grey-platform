/**
 * @jest-environment node
 */
// B3: ClientDataSourceId is the one id lookup for GBP and LSA (it replaces
// agencyForGbpLocation / agencyForLsaCustomer), and the writers of the legacy
// ClientAccount id columns mirror into it through syncClientDataSourceIds.
type IdRow = {
  id: string;
  dataSourceId: string;
  service: string;
  externalId: string;
  active: boolean;
  analyticsKey?: number;
  linkStatus?: string | null;
  linkCheckedAt?: Date | null;
  releasedAt?: Date | null;
};
const store: {
  sources: { id: string; clientAccountId: string; service: string }[];
  ids: IdRow[];
  clients: Record<string, string>; // clientAccountId → agencyId
} = { sources: [], ids: [], clients: {} };

const clientOf = (r: IdRow) => store.sources.find((s) => s.id === r.dataSourceId)!.clientAccountId;
const shape = (r: IdRow) => ({
  ...r,
  dataSource: { clientAccountId: clientOf(r), clientAccount: { agencyId: store.clients[clientOf(r)] } },
});
type Where = {
  service?: string;
  active?: boolean;
  dataSourceId?: string;
  id?: { in: string[] };
  externalId?: string | { in: string[] };
  dataSource?: { clientAccountId?: string | { not: string } };
};
function match(r: IdRow, w: Where) {
  if (w.service && r.service !== w.service) return false;
  if (w.active !== undefined && r.active !== w.active) return false;
  if (w.dataSourceId && r.dataSourceId !== w.dataSourceId) return false;
  if (w.id && !w.id.in.includes(r.id)) return false;
  if (typeof w.externalId === "string" && r.externalId !== w.externalId) return false;
  if (w.externalId && typeof w.externalId === "object" && !w.externalId.in.includes(r.externalId)) return false;
  const cid = w.dataSource?.clientAccountId;
  if (typeof cid === "string" && clientOf(r) !== cid) return false;
  if (cid && typeof cid === "object" && clientOf(r) === cid.not) return false;
  return true;
}

jest.mock("@/lib/prisma", () => {
  const db = {
    clientDataSource: {
      upsert: jest.fn(async ({ where }: { where: { clientAccountId_service: { clientAccountId: string; service: string } } }) => {
        const k = where.clientAccountId_service;
        let s = store.sources.find((x) => x.clientAccountId === k.clientAccountId && x.service === k.service);
        if (!s) store.sources.push((s = { id: `ds${store.sources.length}`, ...k }));
        return { id: s.id };
      }),
    },
    clientDataSourceId: {
      findUnique: jest.fn(async ({ where }: { where: { service_externalId: { service: string; externalId: string } } }) => {
        const k = where.service_externalId;
        const r = store.ids.find((x) => x.service === k.service && x.externalId === k.externalId);
        return r ? shape(r) : null;
      }),
      findFirst: jest.fn(async ({ where }: { where: Where }) => store.ids.find((r) => match(r, where)) ?? null),
      findMany: jest.fn(async ({ where }: { where: Where }) => store.ids.filter((r) => match(r, where)).map(shape)),
      create: jest.fn(async ({ data }: { data: Omit<IdRow, "id" | "active"> }) => {
        if (store.ids.some((x) => x.service === data.service && x.externalId === data.externalId)) throw new Error("P2002");
        store.ids.push({ id: `id${store.ids.length}`, active: true, analyticsKey: 100 + store.ids.length, linkStatus: null, ...data });
      }),
      update: jest.fn(async ({ where, data }: { where: { id: string }; data: Partial<IdRow> }) => {
        Object.assign(store.ids.find((x) => x.id === where.id)!, data);
      }),
      updateMany: jest.fn(async ({ where, data }: { where: Where; data: Partial<IdRow> }) => {
        store.ids.filter((r) => match(r, where)).forEach((r) => Object.assign(r, data));
      }),
    },
  };
  return { __esModule: true, default: db };
});

import prisma from "@/lib/prisma";
import {
  anyOwnerOfExternalId,
  DataSourceIdReleaseError,
  DataSourceIdTakenError,
  addClientDataSourceId,
  externalIdRow,
  releaseDataSourceId,
  retireReplacedAdsId,
  setAdsLinkStatus,
  clientExternalIds,
  externalIdsByClient,
  idFieldsOf,
  normalizeExternalId,
  ownerOfExternalId,
  parseExternalIds,
  syncClientDataSourceIds,
} from "../data-source-ids";

const tx = prisma as never;

beforeEach(() => {
  store.sources = [];
  store.ids = [];
  store.clients = { c_magnet: "agency_magnet", c_b: "agency_b", c_b2: "agency_b" };
});

describe("normalizing (same as the B1 backfill)", () => {
  it("GBP: the bare location id from any form", () => {
    expect(normalizeExternalId("GOOGLE_GBP", "accounts/1/locations/9")).toBe("9");
    expect(normalizeExternalId("GOOGLE_GBP", "accounts/1/locations/9/localPosts/5")).toBe("9");
    expect(normalizeExternalId("GOOGLE_GBP", "locations/9")).toBe("9");
    expect(normalizeExternalId("GOOGLE_GBP", " 9 ")).toBe("9");
  });

  it("Ads: digits only; a list splits, dedupes and drops blanks", () => {
    expect(normalizeExternalId("GOOGLE_ADS", "439-351-0294")).toBe("4393510294");
    expect(parseExternalIds("GOOGLE_ADS", "111, 439-351-0294,,111")).toEqual(["111", "4393510294"]);
    expect(parseExternalIds("GOOGLE_ADS", null)).toEqual([]);
  });
});

describe("syncClientDataSourceIds + lookups", () => {
  it("records a client's ids; the owner lookup returns that client and its agency", async () => {
    await syncClientDataSourceIds(tx, "c_b", { GOOGLE_GBP: "accounts/1/locations/9, 8", GOOGLE_ADS: "222-000-0002" });
    expect(await ownerOfExternalId("GOOGLE_GBP", "accounts/7/locations/9")).toEqual({ clientAccountId: "c_b", agencyId: "agency_b" });
    expect(await ownerOfExternalId("GOOGLE_ADS", "2220000002")).toEqual({ clientAccountId: "c_b", agencyId: "agency_b" });
    expect(await clientExternalIds("c_b", "GOOGLE_GBP")).toEqual(["9", "8"]);
  });

  it("an id on no client has no owner", async () => {
    expect(await ownerOfExternalId("GOOGLE_GBP", "locations/9")).toBeNull();
    expect(await ownerOfExternalId("GOOGLE_ADS", "")).toBeNull();
  });

  it("an id removed from the field is deactivated (never deleted) and no longer resolves; adding it back reactivates", async () => {
    await syncClientDataSourceIds(tx, "c_b", { GOOGLE_GBP: "9,8" });
    await syncClientDataSourceIds(tx, "c_b", { GOOGLE_GBP: "8" });
    expect(store.ids).toHaveLength(2);
    expect(await ownerOfExternalId("GOOGLE_GBP", "9")).toBeNull();
    expect(await clientExternalIds("c_b", "GOOGLE_GBP")).toEqual(["8"]);
    await syncClientDataSourceIds(tx, "c_b", { GOOGLE_GBP: "9,8" });
    expect(store.ids).toHaveLength(2);
    expect(await ownerOfExternalId("GOOGLE_GBP", "9")).toMatchObject({ clientAccountId: "c_b" });
  });

  it("clearing the field deactivates every id for that service only", async () => {
    await syncClientDataSourceIds(tx, "c_b", { GOOGLE_GBP: "9", GOOGLE_ADS: "111" });
    await syncClientDataSourceIds(tx, "c_b", { GOOGLE_GBP: null });
    expect(await clientExternalIds("c_b", "GOOGLE_GBP")).toEqual([]);
    expect(await clientExternalIds("c_b", "GOOGLE_ADS")).toEqual(["111"]);
  });

  it("agency B can't take agency A's (Magnet's) id: refused before anything is written", async () => {
    await syncClientDataSourceIds(tx, "c_magnet", { GOOGLE_ADS: "1110000001" });
    const before = JSON.stringify(store);
    await expect(syncClientDataSourceIds(tx, "c_b", { GOOGLE_GBP: "5", GOOGLE_ADS: "111-000-0001" })).rejects.toBeInstanceOf(
      DataSourceIdTakenError,
    );
    expect(JSON.stringify(store)).toBe(before);
    expect(await ownerOfExternalId("GOOGLE_ADS", "1110000001")).toEqual({ clientAccountId: "c_magnet", agencyId: "agency_magnet" });
  });

  it("an inactive id still belongs to its client (rows are never moved)", async () => {
    await syncClientDataSourceIds(tx, "c_magnet", { GOOGLE_GBP: "9" });
    await syncClientDataSourceIds(tx, "c_magnet", { GOOGLE_GBP: "" });
    await expect(syncClientDataSourceIds(tx, "c_b", { GOOGLE_GBP: "9" })).rejects.toBeInstanceOf(DataSourceIdTakenError);
  });

  it("addClientDataSourceId keeps the client's other ids", async () => {
    await syncClientDataSourceIds(tx, "c_b", { GOOGLE_ADS: "111" });
    expect(await addClientDataSourceId(tx, "c_b", "GOOGLE_ADS", "222-2")).toBe("2222");
    expect(await clientExternalIds("c_b", "GOOGLE_ADS")).toEqual(["111", "2222"]);
  });

  it("externalIdsByClient groups active ids by client", async () => {
    await syncClientDataSourceIds(tx, "c_b", { GOOGLE_GBP: "1,2" });
    await syncClientDataSourceIds(tx, "c_b2", { GOOGLE_GBP: "3" });
    expect(await externalIdsByClient("GOOGLE_GBP")).toEqual([
      { clientAccountId: "c_b", agencyId: "agency_b", ids: ["1", "2"], linkStatus: { "1": null, "2": null } },
      { clientAccountId: "c_b2", agencyId: "agency_b", ids: ["3"], linkStatus: { "3": null } },
    ]);
  });
});

it("idFieldsOf maps only the legacy id fields present in a patch", () => {
  expect(idFieldsOf({})).toBeNull();
  expect(idFieldsOf({ gbpLocationIds: "9" })).toEqual({ GOOGLE_GBP: "9" });
  expect(idFieldsOf({ lsaCustomerId: null })).toEqual({ GOOGLE_ADS: null });
});

describe("grey Ads link status (B3 review)", () => {
  it("setAdsLinkStatus stores the status on the owning client's id only", async () => {
    await syncClientDataSourceIds(tx, "c_b", { GOOGLE_ADS: "222-000-0002" });
    await setAdsLinkStatus(tx, "c_magnet", "2220000002", "ACTIVE");
    expect((await externalIdRow("GOOGLE_ADS", "2220000002"))?.linkStatus).toBeNull();
    await setAdsLinkStatus(tx, "c_b", "222-000-0002", "PENDING");
    expect(await externalIdRow("GOOGLE_ADS", "2220000002")).toEqual({
      clientAccountId: "c_b",
      agencyId: "agency_b",
      externalId: "2220000002",
      linkStatus: "PENDING",
    });
  });

  it("externalIdsByClient carries each id's link status", async () => {
    await syncClientDataSourceIds(tx, "c_b", { GOOGLE_ADS: "1,2" });
    await setAdsLinkStatus(tx, "c_b", "2", "ACTIVE");
    expect((await externalIdsByClient("GOOGLE_ADS"))[0].linkStatus).toEqual({ "1": null, "2": "ACTIVE" });
  });
});

it("anyOwnerOfExternalId sees an inactive row's client too (ownerOfExternalId doesn't)", async () => {
  await syncClientDataSourceIds(tx, "c_b", { GOOGLE_ADS: "111-000-0001" });
  await syncClientDataSourceIds(tx, "c_b", { GOOGLE_ADS: null });
  expect(await ownerOfExternalId("GOOGLE_ADS", "1110000001")).toBeNull();
  expect(await anyOwnerOfExternalId("GOOGLE_ADS", "111-000-0001")).toBe("c_b");
  expect(await anyOwnerOfExternalId("GOOGLE_ADS", "999")).toBeNull();
});

describe("releaseDataSourceId (B3 review)", () => {
  const noData = jest.fn(async () => false);

  beforeEach(async () => {
    noData.mockClear();
    // A mistyped id that was removed from the client (inactive).
    await syncClientDataSourceIds(tx, "c_b", { GOOGLE_ADS: "1110000001" });
    await syncClientDataSourceIds(tx, "c_b", { GOOGLE_ADS: null });
  });

  it("frees the id for its real owner: the row stays with its client, renamed, with releasedAt", async () => {
    await expect(syncClientDataSourceIds(tx, "c_magnet", { GOOGLE_ADS: "1110000001" })).rejects.toBeInstanceOf(
      DataSourceIdTakenError,
    );
    await releaseDataSourceId("c_b", "GOOGLE_ADS", "111-000-0001", noData);
    expect(noData).toHaveBeenCalledWith(100, "1110000001");
    const released = store.ids.find((r) => r.analyticsKey === 100)!;
    expect(released.externalId).toBe(`1110000001~released~${released.id}`);
    expect(released.releasedAt).toBeInstanceOf(Date);
    expect(released.active).toBe(false);
    expect(clientOf(released)).toBe("c_b");
    // The real owner can now add it.
    await syncClientDataSourceIds(tx, "c_magnet", { GOOGLE_ADS: "1110000001" });
    expect(await ownerOfExternalId("GOOGLE_ADS", "1110000001")).toEqual({ clientAccountId: "c_magnet", agencyId: "agency_magnet" });
  });

  it("refuses an active id", async () => {
    await syncClientDataSourceIds(tx, "c_b", { GOOGLE_ADS: "1110000001" });
    await expect(releaseDataSourceId("c_b", "GOOGLE_ADS", "1110000001", noData)).rejects.toBeInstanceOf(DataSourceIdReleaseError);
  });

  it("refuses an id with data", async () => {
    await expect(releaseDataSourceId("c_b", "GOOGLE_ADS", "1110000001", async () => true)).rejects.toThrow("has data");
    expect(store.ids[0].externalId).toBe("1110000001");
  });

  it("refuses another client's id (agency A can't release agency B's id)", async () => {
    await expect(releaseDataSourceId("c_magnet", "GOOGLE_ADS", "1110000001", noData)).rejects.toBeInstanceOf(
      DataSourceIdReleaseError,
    );
    expect(noData).not.toHaveBeenCalled();
  });

  it("an unanswerable data check releases nothing", async () => {
    await expect(
      releaseDataSourceId("c_b", "GOOGLE_ADS", "1110000001", async () => {
        throw new Error("ANALYTICS_READER_URL is not set");
      }),
    ).rejects.toThrow("ANALYTICS_READER_URL");
    expect(store.ids[0].externalId).toBe("1110000001");
  });

  it("the same client can add the id again later as a fresh row", async () => {
    await releaseDataSourceId("c_b", "GOOGLE_ADS", "1110000001", noData);
    await syncClientDataSourceIds(tx, "c_b", { GOOGLE_ADS: "1110000001" });
    expect(await clientExternalIds("c_b", "GOOGLE_ADS")).toEqual(["1110000001"]);
    expect(store.ids).toHaveLength(2);
  });
});

describe("retireReplacedAdsId (client access: a re-typed Ads id)", () => {
  const noData = jest.fn(async () => false);
  beforeEach(async () => {
    noData.mockClear();
    await syncClientDataSourceIds(tx, "c_b", { GOOGLE_ADS: "1110000001" });
  });

  it("an unlinked earlier id goes inactive and is released, so its real owner can add it", async () => {
    store.ids[0].linkStatus = "PENDING";
    expect(await retireReplacedAdsId("c_b", "111-000-0001", noData)).toBe("released");
    expect(store.ids[0]).toMatchObject({ active: false, externalId: `1110000001~released~${store.ids[0].id}` });
    await syncClientDataSourceIds(tx, "c_magnet", { GOOGLE_ADS: "1110000001" });
    expect(await ownerOfExternalId("GOOGLE_ADS", "1110000001")).toEqual({ clientAccountId: "c_magnet", agencyId: "agency_magnet" });
  });

  it("a linked (ACTIVE) id is left alone", async () => {
    store.ids[0].linkStatus = "ACTIVE";
    expect(await retireReplacedAdsId("c_b", "1110000001", noData)).toBe("kept");
    expect(store.ids[0]).toMatchObject({ active: true, externalId: "1110000001" });
  });

  it("an id with data only goes inactive", async () => {
    const warn = jest.spyOn(console, "warn").mockImplementation(() => {});
    expect(await retireReplacedAdsId("c_b", "1110000001", async () => true)).toBe("inactive");
    expect(store.ids[0]).toMatchObject({ active: false, externalId: "1110000001" });
    warn.mockRestore();
  });

  it("another client's id is never touched", async () => {
    expect(await retireReplacedAdsId("c_magnet", "1110000001", noData)).toBe("none");
    expect(store.ids[0]).toMatchObject({ active: true, externalId: "1110000001" });
    expect(noData).not.toHaveBeenCalled();
  });
});
