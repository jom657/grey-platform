/**
 * @jest-environment node
 */
jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: {
    agency: { findMany: jest.fn() },
    clientAccount: { groupBy: jest.fn(), findMany: jest.fn() },
    platformIssue: { findMany: jest.fn() },
  },
}));
const senderMock = jest.fn();
jest.mock("@/lib/platform/sender", () => ({ senderStatesForAgencies: (...a: unknown[]) => senderMock(...a) }));

import prisma from "@/lib/prisma";
import { readHealth } from "../read";

const p = prisma as unknown as Record<string, Record<string, jest.Mock>>;
const SINCE = new Date("2026-12-01T00:00:00Z");

const issue = (n: number, over: Record<string, unknown> = {}) => ({
  id: `i${n}`,
  kind: "LOGIN_BROKEN",
  agencyId: "a1",
  clientAccountId: null,
  message: `problem ${n}`,
  fixHref: "/admin/agencies/a1",
  adminOnlyFix: false,
  firstSeenAt: SINCE,
  ...over,
});

const agency = (id: string, name: string, over: Record<string, unknown> = {}) => ({ id, name, clientEmailStartsAt: null, ...over });

beforeEach(() => {
  jest.clearAllMocks();
  p.agency.findMany.mockResolvedValue([agency("a1", "Alpha"), agency("a2", "Beta")]);
  p.clientAccount.groupBy.mockResolvedValue([{ agencyId: "a1", _count: { _all: 4 } }]);
  p.clientAccount.findMany.mockResolvedValue([{ id: "c1", businessName: "Acme Plumbing" }]);
  p.platformIssue.findMany.mockResolvedValue([]);
  senderMock.mockResolvedValue(
    new Map([
      ["a1", { kind: "AGENCY_GMAIL" }],
      ["a2", { kind: "NONE", reason: "x" }],
    ]),
  );
});

describe("readHealth", () => {
  it("groups by agency and kind and caps 10 per group with a more count", async () => {
    p.platformIssue.findMany.mockResolvedValue([
      ...Array.from({ length: 13 }, (_, i) => issue(i)),
      issue(100, { kind: "ANALYTICS_FAILING" }),
      issue(101, { agencyId: "a2" }),
    ]);
    const h = await readHealth({ agencyId: null, role: "ADMIN" });
    const g = h.needsAttention.find((x) => x.agencyId === "a1" && x.kind === "LOGIN_BROKEN")!;
    expect(g.items).toHaveLength(10);
    expect(g.more).toBe(3);
    expect(h.needsAttention).toHaveLength(3);
    expect(h.needsAttention.find((x) => x.agencyId === "a1" && x.kind === "ANALYTICS_FAILING")!.more).toBe(0);
    expect(h.needsAttention.find((x) => x.agencyId === "a2")!.agencyName).toBe("Beta");
  });

  it("gives a MEMBER null fixHref on admin-only items, an ADMIN the link", async () => {
    p.platformIssue.findMany.mockResolvedValue([issue(1, { adminOnlyFix: true }), issue(2)]);
    const member = await readHealth({ agencyId: null, role: "MEMBER" });
    expect(member.needsAttention[0].items.map((i) => i.fixHref)).toEqual([null, "/admin/agencies/a1"]);
    const admin = await readHealth({ agencyId: null, role: "ADMIN" });
    expect(admin.needsAttention[0].items[0].fixHref).toBe("/admin/agencies/a1");
  });

  it("limits rows to the scoped agency", async () => {
    await readHealth({ agencyId: "a1", role: "ADMIN" });
    expect(p.agency.findMany.mock.calls[0][0].where).toEqual({ id: "a1" });
    expect(p.platformIssue.findMany.mock.calls[0][0].where).toMatchObject({ resolvedAt: null, agencyId: "a1" });
  });

  it("lists an agency with zero clients as not set up with zero counts", async () => {
    const h = await readHealth({ agencyId: null, role: "ADMIN" });
    const beta = h.agencies.find((a) => a.id === "a2")!;
    expect(beta).toMatchObject({ clients: 0, logins: 0, analytics: 0, automations: 0, setUp: false });
    expect(h.agencies.find((a) => a.id === "a1")).toMatchObject({ clients: 4, setUp: true });
  });

  it("counts open problems per column and names the client", async () => {
    p.platformIssue.findMany.mockResolvedValue([
      issue(1),
      issue(2, { kind: "ANALYTICS_STALE", clientAccountId: "c1" }),
      issue(3, { kind: "AUTOMATION_FAILED" }),
    ]);
    const h = await readHealth({ agencyId: null, role: "ADMIN" });
    expect(h.agencies.find((a) => a.id === "a1")).toMatchObject({ logins: 1, analytics: 1, automations: 1 });
    const stale = h.needsAttention.find((x) => x.kind === "ANALYTICS_STALE")!;
    expect(stale.items[0].clientName).toBe("Acme Plumbing");
    expect(h.openCount).toBe(3);
  });

  it("maps the client email state", async () => {
    const future = new Date(Date.now() + 5 * 86_400_000);
    p.agency.findMany.mockResolvedValue([
      agency("a1", "Alpha", { clientEmailStartsAt: future }),
      agency("a2", "Beta"),
      agency("a3", "Gamma", { clientEmailStartsAt: new Date(Date.now() - 86_400_000) }),
    ]);
    senderMock.mockResolvedValue(
      new Map([
        ["a1", { kind: "AGENCY_GMAIL" }],
        ["a2", { kind: "NONE" }],
        ["a3", { kind: "GREY_AS_AGENCY" }],
      ]),
    );
    const h = await readHealth({ agencyId: null, role: "ADMIN" });
    const by = Object.fromEntries(h.agencies.map((a) => [a.id, a]));
    expect(by.a1).toMatchObject({ clientEmail: "NOTICE", noticeEndsAt: future });
    expect(by.a2).toMatchObject({ clientEmail: "OFF", noticeEndsAt: null });
    expect(by.a3).toMatchObject({ clientEmail: "ON", noticeEndsAt: null });
  });

  it("puts platform-level problems in a Platform group, only when not scoped", async () => {
    p.platformIssue.findMany.mockResolvedValue([issue(1, { kind: "GREY_NOT_CONNECTED", agencyId: null })]);
    const h = await readHealth({ agencyId: null, role: "ADMIN" });
    expect(h.needsAttention[0]).toMatchObject({ agencyId: null, agencyName: "Platform" });
  });
});
