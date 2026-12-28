// Verification engine (Task 5): each access row is checked against the agency's real access.
// Two agencies (A, B) with clients in fixtures; prisma, tenantDb, the resolver, listers,
// ads-link, GBP invitations and fetch are mocked over one in-memory store.

type Row = Record<string, unknown>;
const store = {
  clients: [] as Row[],
  items: [] as Row[],
  dataSources: [] as Row[],
  ids: [] as { service: string; externalId: string; clientAccountId: string; active: boolean }[],
  blog: [] as Row[],
  photo: [] as Row[],
  agencies: {} as Record<string, { kind: string; features: string[] }>,
};

function matches(row: Row, where: Row = {}): boolean {
  return Object.entries(where).every(([k, v]) => {
    if (v && typeof v === "object" && !Array.isArray(v) && !(v instanceof Date)) {
      const o = v as { in?: unknown[]; notIn?: unknown[]; not?: unknown };
      if (o.in) return o.in.includes(row[k]);
      if (o.notIn) return !o.notIn.includes(row[k]);
      if ("not" in o) return row[k] !== o.not;
      return true;
    }
    return row[k] === v;
  });
}
function flatWhere(where: Row = {}): Row {
  const out: Row = {};
  for (const [k, v] of Object.entries(where)) {
    if (k === "clientAccountId_item" || k === "clientAccountId_service") Object.assign(out, v as Row);
    else out[k] = v;
  }
  return out;
}
function table(rows: () => Row[], agencyOf?: (r: Row) => string | undefined, agencyId?: string) {
  const visible = (r: Row) => !agencyId || !agencyOf || agencyOf(r) === agencyId;
  return {
    findMany: jest.fn(async (a: { where?: Row } = {}) => rows().filter((r) => visible(r) && matches(r, flatWhere(a.where)))),
    findFirst: jest.fn(async (a: { where?: Row } = {}) => rows().find((r) => visible(r) && matches(r, flatWhere(a.where))) ?? null),
    findUnique: jest.fn(async (a: { where?: Row } = {}) => rows().find((r) => visible(r) && matches(r, flatWhere(a.where))) ?? null),
    createMany: jest.fn(async (a: { data: Row[] }) => {
      for (const d of a.data) {
        if (agencyId && agencyOf && agencyOf(d) !== agencyId) throw new Error("tenant: not this agency");
        rows().push({ checkedAt: null, doneAt: null, detail: null, adsCustomerId: null, skippedByClient: false, ...d });
      }
      return { count: a.data.length };
    }),
    create: jest.fn(async (a: { data: Row }) => {
      if (agencyId && agencyOf && agencyOf(a.data) !== agencyId) throw new Error("tenant: not this agency");
      const r = { checkedAt: null, doneAt: null, detail: null, adsCustomerId: null, skippedByClient: false, ...a.data };
      rows().push(r);
      return r;
    }),
    updateMany: jest.fn(async (a: { where?: Row; data: Row }) => {
      const hit = rows().filter((r) => visible(r) && matches(r, flatWhere(a.where)));
      for (const r of hit) Object.assign(r, a.data);
      return { count: hit.length };
    }),
    update: jest.fn(async (a: { where: Row; data: Row }) => {
      const r = rows().find((x) => visible(x) && matches(x, flatWhere(a.where)));
      if (!r) throw new Error("not found");
      return Object.assign(r, a.data);
    }),
    upsert: jest.fn(async (a: { where: Row; create: Row; update: Row }) => {
      const r = rows().find((x) => matches(x, flatWhere(a.where)));
      if (r) return Object.assign(r, a.update);
      rows().push({ ...a.create });
      return a.create;
    }),
  };
}
const clientAgency = (r: Row) => store.clients.find((c) => c.id === r.clientAccountId)?.agencyId as string | undefined;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function makeDb(agencyId?: string): any {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const db: any = {
    clientAccount: {
      ...table(() => store.clients, (r) => r.agencyId as string, agencyId),
      findUnique: jest.fn(async (a: { where: Row }) => {
        const c = store.clients.find((x) => x.id === a.where.id && (!agencyId || x.agencyId === agencyId));
        return c ? { ...c, agency: store.agencies[c.agencyId as string] } : null;
      }),
    },
    clientAccessItem: table(() => store.items, clientAgency, agencyId),
    clientDataSource: table(() => store.dataSources),
    blogAutomationConfig: table(() => store.blog),
    photoAutomationConfig: table(() => store.photo),
    $transaction: jest.fn(async (fn: (tx: unknown) => Promise<unknown>) => fn(db)),
  };
  return db;
}

jest.mock("@/lib/prisma", () => ({ __esModule: true, default: makeDb() }));
jest.mock("@/lib/tenant/db", () => ({ tenantDb: jest.fn((agencyId: string) => makeDb(agencyId)) }));
jest.mock("@/lib/agents/security/crypto", () => ({ encryptKey: (s: string) => `enc:${s}`, decryptKey: (s: string) => s.replace(/^enc:/, "") }));

const targetsFor: Record<string, { offered: string[]; targets: Record<string, unknown> }> = {};
jest.mock("../targets", () => ({ accessTargets: jest.fn(async (agencyId: string) => targetsFor[agencyId]) }));

class MockClientLoginError extends Error {
  constructor(public code: string, public service: string, public step: string | null = null) {
    super(`No usable ${service} login (${code})`);
    this.name = "ClientLoginError";
  }
}
const resolveLogin = jest.fn(async (t: { agencyLoginId?: string }) => ({ kind: "AGENCY", accessToken: `tok-${t.agencyLoginId}`, accountEmail: null, credentialKey: "k" }));
jest.mock("@/lib/platform/client-login", () => ({
  ClientLoginError: MockClientLoginError,
  resolveLogin: (t: unknown) => resolveLogin(t as { agencyLoginId?: string }),
  resolvedLoginFrom: (w: { accessToken: string }) => ({ token: w.accessToken }),
  accessTokenOf: (l: { token: string }) => l.token,
}));

const visible = {
  gbp: [] as { id: string; label: string; website: string | null; title: string }[],
  gsc: [] as { id: string; label: string }[],
  ga: [] as { id: string; label: string; website?: string | null }[],
  ads: [] as { id: string; label: string }[],
};
const gbpLocations = jest.fn(async () => visible.gbp);
const gscSites = jest.fn(async () => visible.gsc);
const gaProperties = jest.fn(async () => visible.ga);
const adsCustomers = jest.fn(async () => visible.ads);
jest.mock("@/lib/platform/visible-properties", () => ({
  gbpLocations: () => gbpLocations(),
  gscSites: () => gscSites(),
  gaProperties: () => gaProperties(),
  adsCustomers: () => adsCustomers(),
}));

class MockTakenError extends Error {
  constructor(public service: string, public externalId: string) {
    super("taken");
    this.name = "DataSourceIdTakenError";
  }
}
jest.mock("@/lib/platform/data-source-ids", () => ({
  DataSourceIdTakenError: MockTakenError,
  clientExternalIds: jest.fn(async (clientAccountId: string, service: string) =>
    store.ids.filter((i) => i.clientAccountId === clientAccountId && i.service === service && i.active).map((i) => i.externalId)),
  anyOwnerOfExternalId: jest.fn(async (service: string, id: string) =>
    store.ids.find((i) => i.service === service && i.externalId === id)?.clientAccountId ?? null),
  addClientDataSourceId: jest.fn(async (_tx: unknown, clientAccountId: string, service: string, id: string) => {
    const owner = store.ids.find((i) => i.service === service && i.externalId === id);
    if (owner && owner.clientAccountId !== clientAccountId) throw new MockTakenError(service, id);
    if (!owner) store.ids.push({ service, externalId: id, clientAccountId, active: true });
    if (!store.dataSources.find((d) => d.clientAccountId === clientAccountId && d.service === service)) {
      store.dataSources.push({ clientAccountId, service, agencyLoginId: null, pinned: null });
    }
    return id;
  }),
  retireReplacedAdsId: (c: string, prev: string) => retireReplacedAdsId(c, prev),
}));
const retireReplacedAdsId = jest.fn<Promise<string>, [string, string]>(async () => "released");

class MockAdsLinkError extends Error {}
const adsStatus = { value: "PENDING" };
const sendAdsLinkRequestFrom = jest.fn(async (_m: unknown, clientAccountId: string, raw: string) => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { assertOutboundAllowed } = require("@/lib/platform/outbound");
  assertOutboundAllowed("ads", raw);
  store.ids.push({ service: "GOOGLE_ADS", externalId: raw, clientAccountId, active: true });
  return { status: "PENDING", resourceName: "r" };
});
const readAdsLinkStatusFrom = jest.fn(async () => adsStatus.value);
const agencyManagerLogin = jest.fn(async (agencyId: string) => ({ managerId: "9998887777", headers: {}, pinned: "AGENCY", agencyId }));
jest.mock("@/lib/platform/ads-link", () => ({
  AdsLinkError: MockAdsLinkError,
  assertAdsIdFree: jest.fn(async (clientAccountId: string, id: string) => {
    const owner = store.ids.find((i) => i.service === "GOOGLE_ADS" && i.externalId === id);
    if (owner && owner.clientAccountId !== clientAccountId) throw new MockTakenError("GOOGLE_ADS", id);
  }),
  agencyManagerLogin: (a: string) => agencyManagerLogin(a),
  sendAdsLinkRequestFrom: (m: unknown, c: string, r: string) => sendAdsLinkRequestFrom(m, c, r),
  readAdsLinkStatusFrom: () => readAdsLinkStatusFrom(),
}));

const invitations = { list: [] as { name: string; targetTitle: string | null; targetWebsite: string | null; role: string | null }[] };
const listGbpInvitations = jest.fn(async () => invitations.list);
const acceptGbpInvitation = jest.fn(async (_t: string, name: string) => {
  // Accepting gives the login the location.
  invitations.list = invitations.list.filter((i) => i.name !== name);
  visible.gbp.push({ id: "555", label: "Joe's Plumbing · Main St", website: null, title: "Joe's Plumbing" });
});
jest.mock("@/lib/gbp/invitations", () => ({
  listGbpInvitations: () => listGbpInvitations(),
  acceptGbpInvitation: (t: string, n: string) => acceptGbpInvitation(t, n),
}));

const dnsLookup = jest.fn(async (host: string, opts: unknown) => (host && opts ? [{ address: "93.184.216.34", family: 4 }] : []));
jest.mock("node:dns/promises", () => ({ lookup: (h: string, o: unknown) => dnsLookup(h, o) }));

import { checkAccess, normalizeWpUrl, submitAdsCustomerId, submitWordPress } from "../verify";
import { privateIp } from "@/lib/wordpress/site-guard";
import { accessSummary, loadAccessItems, resetItem, setItemSkipped } from "../items";

const fetchMock = jest.fn();
const realFetch = global.fetch;
const OUTBOUND = process.env.OUTBOUND_MODE;
const item = (clientAccountId: string, key: string) => store.items.find((r) => r.clientAccountId === clientAccountId && r.item === key)!;
const emailTarget = (k: string, loginId = "L-A") => ({ item: k, kind: "email", email: "reports@agency-a.com", agencyLoginId: loginId });
const NOW = new Date("2026-12-07T12:00:00Z");

beforeEach(() => {
  jest.clearAllMocks();
  process.env.OUTBOUND_MODE = "off";
  global.fetch = fetchMock as unknown as typeof fetch;
  store.clients = [
    { id: "c1", agencyId: "A", businessName: "Joe's Plumbing LLC", website: "https://www.joesplumbing.com/", unusedServices: [] },
    { id: "c2", agencyId: "A", businessName: "Other Co", website: "joesplumbing.com", unusedServices: [] },
    { id: "c3", agencyId: "B", businessName: "Bea's Bakery", website: null, unusedServices: [] },
  ];
  store.items = [];
  store.dataSources = [];
  store.ids = [];
  store.blog = [];
  store.photo = [];
  store.agencies = { A: { kind: "WHITE_LABEL", features: ["tool:analytics", "tool:content"] }, B: { kind: "WHITE_LABEL", features: ["tool:analytics", "tool:photos"] } };
  targetsFor.A = {
    offered: ["GBP", "GSC", "GA", "ADS", "WORDPRESS"],
    targets: { GBP: emailTarget("GBP"), GSC: emailTarget("GSC"), GA: emailTarget("GA"), ADS: emailTarget("ADS"), WORDPRESS: { item: "WORDPRESS", kind: "email", email: "hello@agency-a.com" } },
  };
  targetsFor.B = {
    offered: ["GBP", "GSC", "GA", "ADS", "WORDPRESS"],
    targets: {
      GBP: emailTarget("GBP", "L-B"), GSC: emailTarget("GSC", "L-B"), GA: emailTarget("GA", "L-B"),
      ADS: { item: "ADS", kind: "manager", managerCustomerId: "9998887777" },
      WORDPRESS: { item: "WORDPRESS", kind: "email", email: "hi@agency-b.com" },
    },
  };
  visible.gbp = [];
  visible.gsc = [];
  visible.ga = [];
  visible.ads = [];
  invitations.list = [];
  adsStatus.value = "PENDING";
});
afterAll(() => {
  global.fetch = realFetch;
  process.env.OUTBOUND_MODE = OUTBOUND;
});

describe("items", () => {
  test("loadAccessItems creates missing rows (OFF for unused services) in ACCESS_ITEMS order", async () => {
    store.clients[0].unusedServices = ["GOOGLE_GA"];
    targetsFor.A.offered = ["WORDPRESS", "GBP", "GA"];
    const views = await loadAccessItems("A", "c1");
    expect(views.map((v) => [v.item, v.state])).toEqual([["GBP", "WAITING"], ["GA", "OFF"], ["WORDPRESS", "WAITING"]]);
    expect(views[0].target).toEqual(emailTarget("GBP"));
  });

  test("agency B can't load agency A's client", async () => {
    await expect(loadAccessItems("B", "c1")).rejects.toThrow();
    expect(store.items).toHaveLength(0);
  });

  test("client skip of GA adds GOOGLE_GA to unusedServices; undo removes it", async () => {
    await loadAccessItems("A", "c1");
    await setItemSkipped("A", "c1", "GA", true, "client");
    expect(item("c1", "GA")).toMatchObject({ state: "SKIPPED", skippedByClient: true });
    expect(store.clients[0].unusedServices).toEqual(["GOOGLE_GA"]);
    await setItemSkipped("A", "c1", "GA", false, "client");
    expect(item("c1", "GA")).toMatchObject({ state: "WAITING", skippedByClient: false });
    expect(store.clients[0].unusedServices).toEqual([]);
  });

  test("agency turn off → OFF; client undo can't turn it back on", async () => {
    await loadAccessItems("A", "c1");
    await setItemSkipped("A", "c1", "GSC", true, "agency");
    expect(item("c1", "GSC").state).toBe("OFF");
    await setItemSkipped("A", "c1", "GSC", false, "client");
    expect(item("c1", "GSC").state).toBe("OFF");
    await setItemSkipped("A", "c1", "GSC", false, "agency");
    expect(item("c1", "GSC").state).toBe("WAITING");
    expect(store.clients[0].unusedServices).toEqual([]);
  });

  test("resetItem clears the Ads id and keeps data sources", async () => {
    await loadAccessItems("A", "c1");
    Object.assign(item("c1", "ADS"), { state: "DONE", adsCustomerId: "1234567890", doneAt: NOW, detail: "x" });
    store.ids.push({ service: "GOOGLE_ADS", externalId: "1234567890", clientAccountId: "c1", active: true });
    await resetItem("A", "c1", "ADS");
    expect(item("c1", "ADS")).toMatchObject({ state: "WAITING", adsCustomerId: null, detail: null, doneAt: null });
    expect(store.ids).toHaveLength(1);
  });

  test("accessSummary: offered excludes SKIPPED/OFF, done counts DONE", () => {
    expect(accessSummary([{ state: "DONE" }, { state: "SKIPPED" }, { state: "OFF" }, { state: "WAITING" }, { state: "DONE" }])).toEqual({ done: 2, offered: 3 });
  });
});

describe("GBP", () => {
  test("pending invitation for the client is accepted, then the location is linked → DONE", async () => {
    process.env.OUTBOUND_MODE = "live";
    invitations.list = [{ name: "accounts/1/invitations/9", targetTitle: "Joe's Plumbing", targetWebsite: null, role: "MANAGER" }];
    await checkAccess("c1", { items: ["GBP"], now: NOW });
    expect(acceptGbpInvitation).toHaveBeenCalledWith("tok-L-A", "accounts/1/invitations/9");
    expect(item("c1", "GBP")).toMatchObject({ state: "DONE", doneAt: NOW, checkedAt: NOW });
    expect(store.ids).toContainEqual({ service: "GOOGLE_GBP", externalId: "555", clientAccountId: "c1", active: true });
  });

  test("OUTBOUND_MODE=off → INVITE_PENDING, accept not called", async () => {
    invitations.list = [{ name: "accounts/1/invitations/9", targetTitle: "Joe's Plumbing", targetWebsite: null, role: "MANAGER" }];
    await checkAccess("c1", { items: ["GBP"], now: NOW });
    expect(acceptGbpInvitation).not.toHaveBeenCalled();
    expect(item("c1", "GBP")).toMatchObject({ state: "INVITE_PENDING", detail: "Invite received: accept it in Business Profile" });
  });

  test("already-linked location visible → DONE", async () => {
    store.ids.push({ service: "GOOGLE_GBP", externalId: "777", clientAccountId: "c1", active: true });
    visible.gbp = [{ id: "777", label: "Somewhere", website: null, title: "Somewhere" }];
    await checkAccess("c1", { items: ["GBP"], now: NOW });
    expect(item("c1", "GBP").state).toBe("DONE");
  });

  test("client with no website: GBP still matches by unique name", async () => {
    visible.gbp = [{ id: "888", label: "Bea's Bakery · High St", website: null, title: "Bea's Bakery" }];
    await checkAccess("c3", { items: ["GBP"], now: NOW });
    expect(item("c3", "GBP").state).toBe("DONE");
    expect(store.dataSources.find((d) => d.clientAccountId === "c3")).toMatchObject({ agencyLoginId: "L-B" });
  });

  test("invitations call fails but the location is visible → still DONE", async () => {
    const err = jest.spyOn(console, "error").mockImplementation(() => {});
    listGbpInvitations.mockRejectedValueOnce(new Error("Business Profile invitations 403: API disabled"));
    visible.gbp = [{ id: "888", label: "Bea's Bakery · High St", website: null, title: "Bea's Bakery" }];
    await checkAccess("c3", { items: ["GBP"], now: NOW });
    expect(item("c3", "GBP")).toMatchObject({ state: "DONE", detail: null });
    err.mockRestore();
  });

  test("two locations with the client's name → no name match", async () => {
    visible.gbp = [
      { id: "1", label: "Bea's Bakery · A", website: null, title: "Bea's Bakery" },
      { id: "2", label: "Bea's Bakery · B", website: null, title: "Beas Bakery" },
    ];
    await checkAccess("c3", { items: ["GBP"], now: NOW });
    expect(item("c3", "GBP").state).toBe("WAITING");
    expect(store.ids).toHaveLength(0);
  });
});

describe("GSC", () => {
  test("one matching sc-domain property → linked, pinned to the reporting login, DONE", async () => {
    visible.gsc = [{ id: "sc-domain:joesplumbing.com", label: "x" }, { id: "https://other.com/", label: "y" }];
    await checkAccess("c1", { items: ["GSC"], now: NOW });
    expect(item("c1", "GSC").state).toBe("DONE");
    expect(store.ids).toContainEqual({ service: "GOOGLE_GSC", externalId: "sc-domain:joesplumbing.com", clientAccountId: "c1", active: true });
    expect(store.dataSources.find((d) => d.clientAccountId === "c1" && d.service === "GOOGLE_GSC")).toMatchObject({ agencyLoginId: "L-A" });
  });

  test("two URL-prefix matches → NEEDS_PICK, nothing linked", async () => {
    visible.gsc = [{ id: "https://joesplumbing.com/", label: "x" }, { id: "https://www.joesplumbing.com/", label: "y" }];
    await checkAccess("c1", { items: ["GSC"], now: NOW });
    expect(item("c1", "GSC").state).toBe("NEEDS_PICK");
    expect(store.ids).toHaveLength(0);
  });

  test("several matches with exactly one sc-domain property → that one is linked, DONE", async () => {
    visible.gsc = [{ id: "sc-domain:joesplumbing.com", label: "x" }, { id: "https://www.joesplumbing.com/", label: "y" }];
    await checkAccess("c1", { items: ["GSC"], now: NOW });
    expect(item("c1", "GSC").state).toBe("DONE");
    expect(store.ids).toEqual([{ service: "GOOGLE_GSC", externalId: "sc-domain:joesplumbing.com", clientAccountId: "c1", active: true }]);
  });

  test("two sc-domain matches → NEEDS_PICK", async () => {
    visible.gsc = [{ id: "sc-domain:joesplumbing.com", label: "x" }, { id: "sc-domain:shop.joesplumbing.com", label: "y" }];
    await checkAccess("c1", { items: ["GSC"], now: NOW });
    expect(item("c1", "GSC").state).toBe("NEEDS_PICK");
    expect(store.ids).toHaveLength(0);
  });

  test("no match → WAITING", async () => {
    visible.gsc = [{ id: "https://other.com/", label: "y" }];
    await checkAccess("c1", { items: ["GSC"], now: NOW });
    expect(item("c1", "GSC")).toMatchObject({ state: "WAITING", checkedAt: NOW });
  });

  test("match owned by another client → WAITING", async () => {
    store.ids.push({ service: "GOOGLE_GSC", externalId: "sc-domain:joesplumbing.com", clientAccountId: "c2", active: true });
    visible.gsc = [{ id: "sc-domain:joesplumbing.com", label: "x" }];
    await checkAccess("c1", { items: ["GSC"], now: NOW });
    expect(item("c1", "GSC")).toMatchObject({ state: "WAITING", detail: "Matches a property already on another client" });
    expect(store.ids.filter((i) => i.clientAccountId === "c1")).toHaveLength(0);
  });

  test("client website null or shared host → no domain link", async () => {
    visible.gsc = [{ id: "sc-domain:facebook.com", label: "x" }, { id: "https://bakery.example/", label: "y" }];
    await checkAccess("c3", { items: ["GSC"], now: NOW });
    expect(item("c3", "GSC").state).toBe("WAITING");
    store.clients[2].website = "https://www.facebook.com/beasbakery";
    await checkAccess("c3", { items: ["GSC"], now: new Date(NOW.getTime() + 120_000) });
    expect(item("c3", "GSC").state).toBe("WAITING");
    expect(store.ids).toHaveLength(0);
  });
});

describe("GA", () => {
  test("stream URL on the client's domain → DONE", async () => {
    visible.ga = [{ id: "123", label: "Joe", website: "https://joesplumbing.com" }, { id: "456", label: "x", website: "https://nope.com" }];
    await checkAccess("c1", { items: ["GA"], now: NOW });
    expect(item("c1", "GA").state).toBe("DONE");
    expect(store.ids).toContainEqual({ service: "GOOGLE_GA", externalId: "123", clientAccountId: "c1", active: true });
  });

  test("existing GA ids on a different login → NEEDS_PICK \"Already linked through another login\", no re-pin", async () => {
    store.ids.push({ service: "GOOGLE_GA", externalId: "999", clientAccountId: "c1", active: true });
    store.dataSources.push({ clientAccountId: "c1", service: "GOOGLE_GA", agencyLoginId: "L-OTHER", pinned: null });
    visible.ga = [{ id: "123", label: "Joe", website: "https://joesplumbing.com" }];
    await checkAccess("c1", { items: ["GA"], now: NOW });
    expect(item("c1", "GA")).toMatchObject({ state: "NEEDS_PICK", detail: "Already linked through another login" });
    expect(store.dataSources[0].agencyLoginId).toBe("L-OTHER");
    expect(store.ids.map((i) => i.externalId)).toEqual(["999"]);
  });
});

describe("ADS manager mode (agency B)", () => {
  test("submitAdsCustomerId with OUTBOUND off → WAITING \"Link request not sent yet\"", async () => {
    const r = await submitAdsCustomerId("c3", "123-456-7890");
    expect(r).toEqual({ ok: true, state: "WAITING" });
    expect(item("c3", "ADS")).toMatchObject({ state: "WAITING", detail: "Link request not sent yet", adsCustomerId: "1234567890" });
    expect(store.ids).toHaveLength(0);
  });

  test("link status ACTIVE → DONE", async () => {
    await loadAccessItems("B", "c3");
    item("c3", "ADS").adsCustomerId = "1234567890";
    store.ids.push({ service: "GOOGLE_ADS", externalId: "1234567890", clientAccountId: "c3", active: true });
    adsStatus.value = "ACTIVE";
    await checkAccess("c3", { items: ["ADS"], now: NOW });
    expect(item("c3", "ADS").state).toBe("DONE");
  });

  test("PENDING → WAITING", async () => {
    await loadAccessItems("B", "c3");
    item("c3", "ADS").adsCustomerId = "1234567890";
    store.ids.push({ service: "GOOGLE_ADS", externalId: "1234567890", clientAccountId: "c3", active: true });
    await checkAccess("c3", { items: ["ADS"], now: NOW });
    expect(item("c3", "ADS").state).toBe("WAITING");
    expect(readAdsLinkStatusFrom).toHaveBeenCalled();
  });

  test("submit in live mode sends the request from the agency's manager", async () => {
    process.env.OUTBOUND_MODE = "live";
    const r = await submitAdsCustomerId("c3", "1234567890");
    expect(r).toEqual({ ok: true, state: "WAITING" });
    expect(agencyManagerLogin).toHaveBeenCalledWith("B");
    expect(store.ids).toContainEqual({ service: "GOOGLE_ADS", externalId: "1234567890", clientAccountId: "c3", active: true });
  });

  test("9 digits → error", async () => {
    const r = await submitAdsCustomerId("c3", "123456789");
    expect(r.ok).toBe(false);
    expect(sendAdsLinkRequestFrom).not.toHaveBeenCalled();
  });

  test("id owned by another client → error, nothing sent", async () => {
    store.ids.push({ service: "GOOGLE_ADS", externalId: "1234567890", clientAccountId: "c1", active: true });
    const r = await submitAdsCustomerId("c3", "1234567890");
    expect(r.ok).toBe(false);
    expect(sendAdsLinkRequestFrom).not.toHaveBeenCalled();
  });
});

describe("ADS manager mode fixes", () => {
  test("re-typing a different id retires the earlier one once the new one is sent", async () => {
    process.env.OUTBOUND_MODE = "live";
    await submitAdsCustomerId("c3", "1234567890");
    expect(retireReplacedAdsId).not.toHaveBeenCalled();
    expect(await submitAdsCustomerId("c3", "2223334444")).toEqual({ ok: true, state: "WAITING" });
    expect(retireReplacedAdsId).toHaveBeenCalledWith("c3", "1234567890");
    expect(item("c3", "ADS").adsCustomerId).toBe("2223334444");
  });

  test("re-typing the same id, or a new id Google rejects, retires nothing", async () => {
    process.env.OUTBOUND_MODE = "live";
    await submitAdsCustomerId("c3", "1234567890");
    await submitAdsCustomerId("c3", "123-456-7890");
    sendAdsLinkRequestFrom.mockRejectedValueOnce(new MockAdsLinkError("Google Ads link request 400: INVALID_CUSTOMER_ID"));
    expect((await submitAdsCustomerId("c3", "2223334444")).ok).toBe(false);
    expect(retireReplacedAdsId).not.toHaveBeenCalled();
  });

  test("Google rejects the id → later checks don't re-send; a new submit does", async () => {
    process.env.OUTBOUND_MODE = "live";
    sendAdsLinkRequestFrom.mockRejectedValueOnce(new MockAdsLinkError("Google Ads link request 400: INVALID_CUSTOMER_ID"));
    const r = await submitAdsCustomerId("c3", "1234567890");
    expect(r.ok).toBe(false);
    expect(item("c3", "ADS").detail).toMatch(/^Google rejected this Ads id/);
    await checkAccess("c3", { items: ["ADS"], now: new Date(Date.now() + 120_000) });
    await checkAccess("c3", { items: ["ADS"], now: new Date(Date.now() + 240_000), force: true });
    expect(sendAdsLinkRequestFrom).toHaveBeenCalledTimes(1);
    expect(item("c3", "ADS").detail).toMatch(/^Google rejected this Ads id/);
    expect(await submitAdsCustomerId("c3", "1234567890")).toEqual({ ok: true, state: "WAITING" });
    expect(sendAdsLinkRequestFrom).toHaveBeenCalledTimes(2);
  });

  test("a rejection during a check is remembered too", async () => {
    await submitAdsCustomerId("c3", "1234567890"); // OUTBOUND off: stored, not sent
    process.env.OUTBOUND_MODE = "live";
    sendAdsLinkRequestFrom.mockRejectedValueOnce(new MockAdsLinkError("Google Ads link request 400: nope"));
    await checkAccess("c3", { items: ["ADS"], now: new Date(Date.now() + 120_000) });
    await checkAccess("c3", { items: ["ADS"], now: new Date(Date.now() + 240_000) });
    expect(sendAdsLinkRequestFrom).toHaveBeenCalledTimes(1);
    expect(item("c3", "ADS")).toMatchObject({ state: "WAITING", adsCustomerId: "1234567890" });
  });

  test("id taken during the send → id cleared from the row, agency detail, error returned", async () => {
    process.env.OUTBOUND_MODE = "live";
    sendAdsLinkRequestFrom.mockRejectedValueOnce(new MockTakenError("GOOGLE_ADS", "1234567890"));
    const r = await submitAdsCustomerId("c3", "1234567890");
    expect(r.ok).toBe(false);
    expect(item("c3", "ADS")).toMatchObject({ state: "WAITING", adsCustomerId: null, detail: "That Google Ads id belongs to another client" });
  });

  test("submitting on a SKIPPED row un-skips it and removes GOOGLE_ADS from unusedServices", async () => {
    await loadAccessItems("B", "c3");
    await setItemSkipped("B", "c3", "ADS", true, "client");
    expect(store.clients[2].unusedServices).toEqual(["GOOGLE_ADS"]);
    await submitAdsCustomerId("c3", "1234567890");
    expect(item("c3", "ADS")).toMatchObject({ state: "WAITING", skippedByClient: false, adsCustomerId: "1234567890" });
    expect(store.clients[2].unusedServices).toEqual([]);
  });

  test("the submit write never touches a row that turned DONE or OFF", async () => {
    await loadAccessItems("B", "c3");
    // The row turns OFF while the request is in flight.
    sendAdsLinkRequestFrom.mockImplementationOnce(async () => {
      item("c3", "ADS").state = "OFF";
      return { status: "ACTIVE", resourceName: "r" };
    });
    process.env.OUTBOUND_MODE = "live";
    await submitAdsCustomerId("c3", "1234567890");
    expect(item("c3", "ADS").state).toBe("OFF");
  });
});

describe("ADS email mode (agency A)", () => {
  test("typed id visible to the reporting login → linked → DONE", async () => {
    visible.ads = [{ id: "1112223333", label: "1112223333" }];
    const r = await submitAdsCustomerId("c1", "111-222-3333");
    expect(r).toEqual({ ok: true, state: "DONE" });
    expect(store.ids).toContainEqual({ service: "GOOGLE_ADS", externalId: "1112223333", clientAccountId: "c1", active: true });
    expect(sendAdsLinkRequestFrom).not.toHaveBeenCalled();
  });

  test("no typed id and nothing linked → WAITING", async () => {
    visible.ads = [{ id: "1112223333", label: "x" }];
    await checkAccess("c1", { items: ["ADS"], now: NOW });
    expect(item("c1", "ADS").state).toBe("WAITING");
  });
});

describe("WordPress", () => {
  const ok = (roles: string[]) => ({ ok: true, status: 200, json: async () => ({ id: 1, roles }) });

  test("200 with editor role → DONE and creds saved encrypted", async () => {
    fetchMock.mockResolvedValueOnce(ok(["editor"]));
    const r = await submitWordPress("c1", { siteUrl: "joesplumbing.com/wp-admin/", username: " joe ", appPassword: "abcd efgh" });
    expect(r).toEqual({ ok: true });
    expect(fetchMock.mock.calls[0][0]).toBe("https://joesplumbing.com/wp-json/wp/v2/users/me?context=edit");
    expect(fetchMock.mock.calls[0][1].headers.Authorization).toBe(`Basic ${Buffer.from("joe:abcd efgh").toString("base64")}`);
    expect(item("c1", "WORDPRESS")).toMatchObject({ state: "DONE" });
    expect(JSON.stringify(item("c1", "WORDPRESS"))).not.toContain("abcd");
    expect(store.blog[0]).toMatchObject({ clientAccountId: "c1", wpSiteUrl: "https://joesplumbing.com", wpUsername: "joe", wpAppPasswordEnc: "enc:abcd efgh" });
    expect(store.photo).toHaveLength(0); // agency A has no photos feature
  });

  test("agency with photos: creds also go to the photo config", async () => {
    fetchMock.mockResolvedValueOnce(ok(["administrator"]));
    await submitWordPress("c3", { siteUrl: "https://bakery.example", username: "bea", appPassword: "pw" });
    expect(store.photo[0]).toMatchObject({ clientAccountId: "c3", wpAppPasswordEnc: "enc:pw" });
  });

  test("401 → \"That password didn't work\"", async () => {
    fetchMock.mockResolvedValueOnce({ ok: false, status: 401, json: async () => ({}) });
    const r = await submitWordPress("c1", { siteUrl: "joesplumbing.com", username: "joe", appPassword: "bad" });
    expect(r).toEqual({ ok: false, error: "That password didn't work" });
    expect(store.blog).toHaveLength(0);
  });

  test("401 rest_not_logged_in → the host strips the header: agency detail, neutral client message", async () => {
    fetchMock.mockResolvedValueOnce({ ok: false, status: 401, json: async () => ({ code: "rest_not_logged_in", message: "You are not currently logged in." }) });
    const r = await submitWordPress("c1", { siteUrl: "joesplumbing.com", username: "joe", appPassword: "pw" });
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.error).not.toMatch(/password|authorization|header/i);
    expect(item("c1", "WORDPRESS")).toMatchObject({
      state: "PROBLEM",
      detail: "Your client's host strips the login header (Authorization); ask the host to pass it through",
    });
    expect(store.blog).toHaveLength(0);
  });

  test("a DNS lookup that hangs is refused after 5 s with the neutral message", async () => {
    jest.useFakeTimers();
    try {
      dnsLookup.mockImplementationOnce(() => new Promise(() => {}));
      const pending = submitWordPress("c1", { siteUrl: "joesplumbing.com", username: "joe", appPassword: "pw" });
      await jest.advanceTimersByTimeAsync(5_000);
      expect(await pending).toEqual({ ok: false, error: "We couldn't reach your site's WordPress" });
      expect(fetchMock).not.toHaveBeenCalled();
      expect(item("c1", "WORDPRESS").state).toBe("PROBLEM");
    } finally {
      jest.useRealTimers();
    }
  });

  test("subscriber role → \"Give this user the Editor role\"", async () => {
    fetchMock.mockResolvedValueOnce(ok(["subscriber"]));
    const r = await submitWordPress("c1", { siteUrl: "joesplumbing.com", username: "joe", appPassword: "pw" });
    expect(r).toEqual({ ok: false, error: "Give this user the Editor role" });
    expect(item("c1", "WORDPRESS").state).not.toBe("DONE");
  });

  test("network error → PROBLEM", async () => {
    fetchMock.mockRejectedValueOnce(new Error("ECONNREFUSED"));
    const r = await submitWordPress("c1", { siteUrl: "joesplumbing.com", username: "joe", appPassword: "pw" });
    expect(r).toEqual({ ok: false, error: "We couldn't reach your site's WordPress" });
    expect(item("c1", "WORDPRESS").state).toBe("PROBLEM");
  });

  test("a redirect to the www site is retried there once; a redirect elsewhere is refused", async () => {
    const redirect = (to: string) => ({ ok: false, status: 301, headers: { get: () => to }, json: async () => ({}) });
    fetchMock.mockResolvedValueOnce(redirect("https://www.joesplumbing.com/wp-json/wp/v2/users/me?context=edit")).mockResolvedValueOnce(ok(["editor"]));
    expect(await submitWordPress("c1", { siteUrl: "joesplumbing.com", username: "joe", appPassword: "pw" })).toEqual({ ok: true });
    expect(store.blog[0].wpSiteUrl).toBe("https://www.joesplumbing.com");

    fetchMock.mockReset();
    fetchMock.mockResolvedValueOnce(redirect("https://evil.example/collect"));
    expect(await submitWordPress("c3", { siteUrl: "bakery.example", username: "bea", appPassword: "pw" })).toEqual({ ok: false, error: "We couldn't reach your site's WordPress" });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  test("SSRF: trailing-dot and private names, odd ports refused; public IP literal allowed", () => {
    expect(normalizeWpUrl("localhost.")).toBeNull();
    expect(normalizeWpUrl("http://metadata.google.internal./computeMetadata")).toBeNull();
    expect(normalizeWpUrl("foo.local.")).toBeNull();
    expect(normalizeWpUrl("example.com:8080")).toBeNull();
    expect(normalizeWpUrl("[::1]")).toBeNull();
    expect(normalizeWpUrl("169.254.169.254")).toBeNull();
    expect(normalizeWpUrl("https://example.com:443/")).toBe("https://example.com");
    expect(normalizeWpUrl("example.com.")).toBe("https://example.com");
    expect(normalizeWpUrl("93.184.216.34")).toBe("https://93.184.216.34");
  });

  test("privateIp covers loopback, private, link-local, CGNAT, ULA and mapped forms", () => {
    for (const ip of ["127.0.0.1", "10.1.2.3", "172.16.0.1", "192.168.1.1", "169.254.169.254", "100.64.0.1", "0.0.0.0", "::1", "fd00::1", "fc00::1", "fe80::1", "::ffff:127.0.0.1", "::ffff:7f00:1", "::ffff:10.0.0.1"]) {
      expect([ip, privateIp(ip)]).toEqual([ip, true]);
    }
    for (const ip of ["8.8.8.8", "93.184.216.34", "2606:4700::1111", "172.32.0.1"]) expect([ip, privateIp(ip)]).toEqual([ip, false]);
  });

  test("privateIp also refuses IPv4-compatible, NAT64, 6to4, benchmarking and 192.0.0/24", () => {
    for (const ip of [
      "::7f00:1", "::127.0.0.1", "::a00:1", "::8.8.8.8", "0:0:0:0:0:0:7f00:1", "::ffff:0:7f00:1", "::ffff:0:10.0.0.1",
      "64:ff9b::7f00:1", "64:ff9b::808:808", "64:ff9b:1::1", "2002:7f00:1::1", "2002::1",
      "198.18.0.1", "198.19.255.254", "192.0.0.1", "fec0::1", "ff02::1", "[::7f00:1]",
    ]) {
      expect([ip, privateIp(ip)]).toEqual([ip, true]);
    }
    for (const ip of ["198.20.0.1", "192.0.1.1", "::ffff:8.8.8.8", "2001:4860:4860::8888"]) expect([ip, privateIp(ip)]).toEqual([ip, false]);
  });

  test("a public name resolving to a private IP is refused before any request", async () => {
    dnsLookup.mockResolvedValueOnce([{ address: "93.184.216.34", family: 4 }, { address: "10.0.0.7", family: 4 }]);
    const r = await submitWordPress("c1", { siteUrl: "joesplumbing.com", username: "joe", appPassword: "pw" });
    expect(r).toEqual({ ok: false, error: "We couldn't reach your site's WordPress" });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(item("c1", "WORDPRESS").state).toBe("PROBLEM");
  });

  test("a redirect hop is checked too (www name resolving to loopback)", async () => {
    fetchMock.mockResolvedValueOnce({ ok: false, status: 301, headers: { get: () => "https://www.joesplumbing.com/wp-json/wp/v2/users/me" }, json: async () => ({}) });
    dnsLookup.mockResolvedValueOnce([{ address: "93.184.216.34", family: 4 }]).mockResolvedValueOnce([{ address: "::ffff:127.0.0.1", family: 6 }]);
    const r = await submitWordPress("c1", { siteUrl: "joesplumbing.com", username: "joe", appPassword: "pw" });
    expect(r.ok).toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  test("a public IP literal is fetched without a lookup", async () => {
    fetchMock.mockResolvedValueOnce(ok(["editor"]));
    expect(await submitWordPress("c1", { siteUrl: "93.184.216.34", username: "joe", appPassword: "pw" })).toEqual({ ok: true });
    expect(dnsLookup).not.toHaveBeenCalled();
    expect(fetchMock.mock.calls[0][0]).toBe("https://93.184.216.34/wp-json/wp/v2/users/me?context=edit");
  });

  test("normalizeWpUrl", () => {
    expect(normalizeWpUrl("example.com/wp-admin/")).toBe("https://example.com");
    expect(normalizeWpUrl("http://Example.com/blog/wp-login.php?x=1")).toBe("https://example.com/blog");
    expect(normalizeWpUrl("https://example.com/")).toBe("https://example.com");
    expect(normalizeWpUrl("not a url")).toBeNull();
    expect(normalizeWpUrl("")).toBeNull();
    expect(normalizeWpUrl("http://localhost:8080")).toBeNull();
    expect(normalizeWpUrl("http://10.0.0.5")).toBeNull();
  });

  test("DONE row can't be overwritten", async () => {
    await loadAccessItems("A", "c1");
    item("c1", "WORDPRESS").state = "DONE";
    const r = await submitWordPress("c1", { siteUrl: "evil.com", username: "x", appPassword: "y" });
    expect(r.ok).toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(store.blog).toHaveLength(0);
  });
});

describe("errors and throttle", () => {
  test("BROKEN reporting login → open rows PROBLEM with agency detail, DONE rows untouched", async () => {
    await loadAccessItems("A", "c1");
    Object.assign(item("c1", "GBP"), { state: "DONE", doneAt: NOW });
    resolveLogin.mockRejectedValue(new MockClientLoginError("broken", "GOOGLE_GSC", "AGENCY"));
    await checkAccess("c1", { now: NOW });
    expect(item("c1", "GBP")).toMatchObject({ state: "DONE", doneAt: NOW, checkedAt: null });
    expect(item("c1", "GSC")).toMatchObject({ state: "PROBLEM", detail: "Search Console login needs reconnecting" });
    expect(item("c1", "GA")).toMatchObject({ state: "PROBLEM", detail: "Google Analytics login needs reconnecting" });
    expect(gbpLocations).not.toHaveBeenCalled();
    resolveLogin.mockReset();
    resolveLogin.mockImplementation(async (t: { agencyLoginId?: string }) => ({ kind: "AGENCY", accessToken: `tok-${t.agencyLoginId}`, accountEmail: null, credentialKey: "k" }));
  });

  test("login already BROKEN when targets are read (waiting \"Reconnect…\") → PROBLEM", async () => {
    targetsFor.A.targets.GSC = { item: "GSC", kind: "waiting", agencyReason: "Reconnect your Google reporting login" };
    targetsFor.A.targets.GA = { item: "GA", kind: "waiting", agencyReason: "Connect your Google reporting login" };
    await checkAccess("c1", { items: ["GSC", "GA"], now: NOW });
    expect(item("c1", "GSC")).toMatchObject({ state: "PROBLEM", detail: "Reconnect your Google reporting login" });
    expect(item("c1", "GA")).toMatchObject({ state: "WAITING", detail: "Connect your Google reporting login" });
  });

  test("a Google error on one row never fails the others", async () => {
    gscSites.mockRejectedValueOnce(new Error("Search Console sites 403: API disabled"));
    visible.ga = [{ id: "123", label: "Joe", website: "https://joesplumbing.com" }];
    await checkAccess("c1", { items: ["GSC", "GA"], now: NOW });
    expect(item("c1", "GSC")).toMatchObject({ state: "PROBLEM", detail: "Search Console sites 403: API disabled" });
    expect(item("c1", "GA").state).toBe("DONE");
  });

  test("second call within 60 s makes no Google calls", async () => {
    await checkAccess("c1", { now: NOW });
    jest.clearAllMocks();
    await checkAccess("c1", { now: new Date(NOW.getTime() + 30_000) });
    expect(resolveLogin).not.toHaveBeenCalled();
    expect(gscSites).not.toHaveBeenCalled();
    expect(listGbpInvitations).not.toHaveBeenCalled();
    // force bypasses 60 s but not 10 s
    await checkAccess("c1", { now: new Date(NOW.getTime() + 5_000), force: true });
    expect(gscSites).not.toHaveBeenCalled();
    await checkAccess("c1", { now: new Date(NOW.getTime() + 30_000), force: true });
    expect(gscSites).toHaveBeenCalled();
  });
});
