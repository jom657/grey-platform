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
  },
}));

import prisma from "@/lib/prisma";
import { ensureFreshIssues } from "../reconcile";
import { onboardingMatrix, onboardingSummary } from "../onboarding";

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

it("summary counts complete/total per agency, including an agency with no clients", async () => {
  p.clientAccount.findMany.mockResolvedValue([
    full({ id: "c1" }),
    full({ id: "c2", clientDrive: null }),
    full({ id: "c3", website: null }),
  ]);
  const s = await onboardingSummary({ agencyId: null });
  expect(s).toEqual([
    { agencyId: "a1", agencyName: "Agency One", complete: 1, total: 3 },
    { agencyId: "a2", agencyName: "Agency Two", complete: 0, total: 0 },
  ]);
});
