/**
 * @jest-environment node
 */
jest.mock("../reconcile", () => ({ ensureFreshIssues: jest.fn(async () => {}) }));
jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: {
    agency: { findMany: jest.fn() },
    clientAccount: { findMany: jest.fn() },
    platformIssue: { findMany: jest.fn() },
    clientConnection: { findMany: jest.fn() },
    agencyConnection: { findMany: jest.fn() },
    platformConnection: { findMany: jest.fn(), findUnique: jest.fn() },
    user: { findMany: jest.fn() },
    $queryRaw: jest.fn(),
  },
}));

import prisma from "@/lib/prisma";
import { ensureFreshIssues } from "../reconcile";
import { agencyChecklists, onboardingMatrix, onboardingSummary } from "../onboarding";

const p = prisma as unknown as Record<string, Record<string, jest.Mock>>;

const ids = (...x: string[]) => x.map((externalId) => ({ externalId }));
const full = (over: Record<string, unknown> = {}) => ({
  id: "c1",
  businessName: "Alpha Plumbing",
  agencyId: "a1",
  website: "https://alpha.test",
  clientDrive: "drive1",
  lsaCustomerId: null,
  unusedServices: [],
  dataSources: [
    { service: "GOOGLE_GBP", ids: ids("loc1") },
    { service: "GOOGLE_GSC", ids: ids("sc-domain:alpha.test") },
    { service: "GOOGLE_GA", ids: ids("123") },
  ],
  ...over,
});

beforeEach(() => {
  jest.clearAllMocks();
  p.agency.findMany.mockResolvedValue([
    { id: "a1", name: "Agency One", kind: "WHITE_LABEL", features: ["tool:lsa"] },
    { id: "a2", name: "Agency Two", kind: "WHITE_LABEL", features: [] },
  ]);
  p.clientAccount.findMany.mockResolvedValue([full()]);
  p.platformIssue.findMany.mockResolvedValue([]);
  p.clientConnection.findMany.mockResolvedValue([]);
  p.agencyConnection.findMany.mockResolvedValue([]);
  p.platformConnection.findMany.mockResolvedValue([]);
  p.$queryRaw.mockResolvedValue([]);
});

const first = async (scope = { agencyId: null as string | null }) => (await onboardingMatrix(scope))[0].clients[0];

it("a client with GBP, GSC, GA, website and Drive is complete; Ads MISSING does not matter", async () => {
  const c = await first();
  expect(c.complete).toBe(true);
  expect(c.cells.GOOGLE_ADS).toBe("MISSING");
  expect(c.cells.LSA).toBe("MISSING");
  expect(ensureFreshIssues).toHaveBeenCalled();
});

it("a client missing Drive is incomplete", async () => {
  p.clientAccount.findMany.mockResolvedValue([full({ clientDrive: null })]);
  const c = await first();
  expect(c.cells.DRIVE).toBe("MISSING");
  expect(c.complete).toBe(false);
});

it("released or empty ids do not count (query filters them)", async () => {
  p.clientAccount.findMany.mockResolvedValue([full({ dataSources: [{ service: "GOOGLE_GBP", ids: [] }] })]);
  const c = await first();
  expect(c.cells.GOOGLE_GBP).toBe("MISSING");
  expect(p.clientAccount.findMany.mock.calls[0][0].select.dataSources.select.ids.where).toEqual({ active: true, releasedAt: null });
});

it("LSA is NOT_APPLICABLE without tool:lsa", async () => {
  p.clientAccount.findMany.mockResolvedValue([full({ id: "c2", agencyId: "a2" })]);
  const rows = await onboardingMatrix({ agencyId: null });
  expect(rows.find((a) => a.agencyId === "a2")!.clients[0].cells.LSA).toBe("NOT_APPLICABLE");
});

it("LSA is CONNECTED when an Ads id is listed in lsaCustomerId; NOT_USED when marked", async () => {
  p.clientAccount.findMany.mockResolvedValue([
    full({
      lsaCustomerId: "999-999-9999, 111-222-3333",
      dataSources: [{ service: "GOOGLE_ADS", ids: ids("1112223333") }],
    }),
    full({ id: "c3", unusedServices: ["GOOGLE_ADS", "LSA"] }),
  ]);
  const [a, b] = (await onboardingMatrix({ agencyId: null }))[0].clients;
  expect(a.cells.GOOGLE_ADS).toBe("CONNECTED");
  expect(a.cells.LSA).toBe("CONNECTED");
  expect(b.cells.GOOGLE_ADS).toBe("NOT_USED");
  expect(b.cells.LSA).toBe("NOT_USED");
});

it("an open LOGIN_BROKEN problem on a client's connection marks that service BROKEN", async () => {
  p.platformIssue.findMany.mockResolvedValue([{ subjectKey: "login:ClientConnection:cc1", clientAccountId: "c1" }]);
  p.clientConnection.findMany.mockResolvedValue([{ id: "cc1", service: "GOOGLE_GA", clientAccountId: "c1" }]);
  const c = await first();
  expect(c.cells.GOOGLE_GA).toBe("BROKEN");
  expect(c.cells.GOOGLE_GBP).toBe("CONNECTED");
  expect(c.complete).toBe(false);
});

it("a broken login on a service with no id stays MISSING", async () => {
  p.clientAccount.findMany.mockResolvedValue([full({ dataSources: [] })]);
  p.platformIssue.findMany.mockResolvedValue([{ subjectKey: "login:ClientConnection:cc1", clientAccountId: "c1" }]);
  p.clientConnection.findMany.mockResolvedValue([{ id: "cc1", service: "GOOGLE_GA", clientAccountId: "c1" }]);
  expect((await first()).cells.GOOGLE_GA).toBe("MISSING");
});

it("scope filters to one agency", async () => {
  await onboardingMatrix({ agencyId: "a2" });
  expect(p.agency.findMany.mock.calls[0][0].where).toEqual({ id: "a2" });
  expect(p.clientAccount.findMany.mock.calls[0][0].where).toMatchObject({ agencyId: "a2" });
});

it("summary is one grouped count per agency (no matrix), including an agency with no clients", async () => {
  p.$queryRaw.mockResolvedValue([
    { agencyId: "a1", total: BigInt(3), complete: BigInt(1), none_linked: BigInt(0), ok_gbp: BigInt(3), ok_gsc: BigInt(1), ok_ga: BigInt(2), ok_website: BigInt(3), ok_drive: BigInt(0) },
  ]);
  const s = await onboardingSummary({ agencyId: null });
  const none = { GOOGLE_GBP: 0, GOOGLE_GSC: 0, GOOGLE_GA: 0, WEBSITE: 0, DRIVE: 0 };
  expect(s).toEqual([
    { agencyId: "a1", agencyName: "Agency One", complete: 1, total: 3, none: 0, ok: { GOOGLE_GBP: 3, GOOGLE_GSC: 1, GOOGLE_GA: 2, WEBSITE: 3, DRIVE: 0 } },
    { agencyId: "a2", agencyName: "Agency Two", complete: 0, total: 0, none: 0, ok: none },
  ]);
  expect(p.clientAccount.findMany).not.toHaveBeenCalled();
  expect(p.$queryRaw).toHaveBeenCalledTimes(1);
});

it("summary counts clients with nothing linked, a NULL from the joins counting as not linked", async () => {
  p.$queryRaw.mockResolvedValue([
    { agencyId: "a1", total: BigInt(4), complete: BigInt(0), none_linked: BigInt(2), ok_gbp: BigInt(2), ok_gsc: BigInt(1), ok_ga: BigInt(2), ok_website: BigInt(2), ok_drive: BigInt(0) },
  ]);
  const s = await onboardingSummary({ agencyId: "a1" });
  expect(s[0].none).toBe(2);
  const sql = ((p.$queryRaw as unknown as jest.Mock).mock.calls[0][0] as string[]).join("?");
  expect(sql).toMatch(/NOT coalesce\(/);
  expect(sql).toMatch(/AS none_linked/);
});

// Final review I9: a cell is BROKEN when the login the client actually resolves
// to is broken: its own login, else the agency's for that service, else the grey account.
describe("BROKEN follows the login the client resolves to", () => {
  it("the agency's GA login is broken and the client has none of its own → BROKEN", async () => {
    p.platformIssue.findMany.mockResolvedValue([{ subjectKey: "login:AgencyConnection:ac1", clientAccountId: null }]);
    p.agencyConnection.findMany.mockResolvedValue([{ id: "ac1", agencyId: "a1", service: "GOOGLE_GA" }]);
    const c = await first();
    expect(c.cells.GOOGLE_GA).toBe("BROKEN");
    expect(c.cells.GOOGLE_GBP).toBe("CONNECTED");
    expect(c.complete).toBe(false);
  });

  it("the client's own working login wins over the agency's broken one", async () => {
    p.platformIssue.findMany.mockResolvedValue([{ subjectKey: "login:AgencyConnection:ac1", clientAccountId: null }]);
    p.agencyConnection.findMany.mockResolvedValue([{ id: "ac1", agencyId: "a1", service: "GOOGLE_GA" }]);
    p.clientConnection.findMany.mockResolvedValue([{ id: "cc9", service: "GOOGLE_GA", clientAccountId: "c1" }]);
    const c = await first();
    expect(c.cells.GOOGLE_GA).toBe("CONNECTED");
    expect(c.complete).toBe(true);
  });

  it("the grey account is down: every Google cell on the grey account is BROKEN, not '75 of 75'", async () => {
    p.platformIssue.findMany.mockResolvedValue([{ subjectKey: "grey:GOOGLE", clientAccountId: null }]);
    const c = await first();
    expect(c.cells.GOOGLE_GBP).toBe("BROKEN");
    expect(c.cells.GOOGLE_GSC).toBe("BROKEN");
    expect(c.cells.GOOGLE_GA).toBe("BROKEN");
    expect(c.complete).toBe(false);
  });

  it("a broken grey login (PlatformConnection GOOGLE) counts as the grey account down", async () => {
    p.platformIssue.findMany.mockResolvedValue([{ subjectKey: "login:PlatformConnection:pc1", clientAccountId: null }]);
    p.platformConnection.findMany.mockResolvedValue([{ id: "pc1", service: "GOOGLE" }]);
    p.agencyConnection.findMany.mockResolvedValue([{ id: "ac2", agencyId: "a1", service: "GOOGLE_GBP" }]);
    const c = await first();
    expect(c.cells.GOOGLE_GBP).toBe("CONNECTED"); // the agency's own GBP login
    expect(c.cells.GOOGLE_GA).toBe("BROKEN");
  });

  it("a pinned login is the only one used: pinned to the agency with no agency login → BROKEN", async () => {
    p.clientAccount.findMany.mockResolvedValue([
      full({
        dataSources: [
          { service: "GOOGLE_GBP", pinned: null, ids: ids("loc1") },
          { service: "GOOGLE_GSC", pinned: null, ids: ids("sc-domain:alpha.test") },
          { service: "GOOGLE_GA", pinned: "AGENCY", ids: ids("123") },
        ],
      }),
    ]);
    const c = await first();
    expect(c.cells.GOOGLE_GA).toBe("BROKEN");
  });
});

it("agency checklist: Logins is not ok when the agency has no own Google login and the grey account is down (review M3)", async () => {
  p.agency.findMany.mockResolvedValue([
    { id: "a1", name: "Agency One", kind: "WHITE_LABEL", brandName: "One", logoUrl: null, replyToEmail: null, features: [] },
  ]);
  p.user.findMany.mockResolvedValue([]);
  p.agencyConnection.findMany.mockResolvedValue([]);
  p.platformConnection.findUnique.mockResolvedValue(null);
  const down = (await agencyChecklists({ agencyId: null }))[0].items.find((i) => i.key === "logins")!;
  expect(down).toMatchObject({ ok: false, detail: "No Google login (the grey account is down)" });
  p.platformConnection.findUnique.mockResolvedValue({ status: "CONNECTED" });
  const up = (await agencyChecklists({ agencyId: null }))[0].items.find((i) => i.key === "logins")!;
  expect(up).toMatchObject({ ok: true, detail: "Grey fallback" });
});
