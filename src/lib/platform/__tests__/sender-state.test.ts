/**
 * @jest-environment node
 */
// Operator console Task 2: the sender rule as a pure function plus a set-based
// loader, shared by pickSender and the Health page. No network.
jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: {
    clientAccount: { findUnique: jest.fn() },
    project: { findUnique: jest.fn() },
    agency: { findUnique: jest.fn(), findMany: jest.fn() },
    agencyConnection: { findMany: jest.fn() },
    platformConnection: { findUnique: jest.fn() },
  },
}));
jest.mock("@/lib/agencies/google", () => ({ resolveAgencyGoogle: jest.fn() }));
jest.mock("@/lib/agencies/google-oauth", () => ({
  googleClientFor: jest.fn(() => ({ id: "plat-id", secret: "s" })),
  googleReconnectNeeded: jest.fn((_s: string, id: string | null) => id !== "plat-id"),
}));
jest.mock("@/lib/platform/google", () => ({ getPlatformGoogleAuth: jest.fn() }));
jest.mock("@/lib/platform/connections", () => {
  class PlatformConnectionError extends Error {}
  return { getPlatformConnection: jest.fn(), PlatformConnectionError };
});

import prisma from "@/lib/prisma";
import { senderStateFromRows, senderStatesForAgencies } from "@/lib/platform/sender";

const agencyMany = prisma.agency.findMany as jest.Mock;
const connMany = prisma.agencyConnection.findMany as jest.Mock;
const greyOne = prisma.platformConnection.findUnique as jest.Mock;

const ok = { status: "CONNECTED", oauthClientIdOk: true };

describe("senderStateFromRows", () => {
  it("own Gmail connected -> AGENCY_GMAIL", () => {
    expect(senderStateFromRows({ replyToEmail: null, agencyGmail: ok, greyConnected: false }).kind).toBe("AGENCY_GMAIL");
  });
  it("own Gmail broken -> NONE, no grey fallback", () => {
    expect(
      senderStateFromRows({ replyToEmail: "a@b.c", agencyGmail: { status: "BROKEN", oauthClientIdOk: true }, greyConnected: true }),
    ).toEqual({ kind: "NONE", reason: "Agency Gmail is broken: reconnect it" });
  });
  it("old OAuth client counts as broken", () => {
    expect(
      senderStateFromRows({ replyToEmail: "a@b.c", agencyGmail: { status: "CONNECTED", oauthClientIdOk: false }, greyConnected: true }),
    ).toEqual({ kind: "NONE", reason: "Agency Gmail is broken: reconnect it" });
  });
  it("no own Gmail, grey connected, reply-to set -> GREY_AS_AGENCY", () => {
    expect(senderStateFromRows({ replyToEmail: "a@b.c", agencyGmail: null, greyConnected: true }).kind).toBe("GREY_AS_AGENCY");
  });
  it("grey connected without reply-to -> NONE", () => {
    expect(senderStateFromRows({ replyToEmail: null, agencyGmail: null, greyConnected: true })).toEqual({
      kind: "NONE",
      reason: "Agency has no reply-to address for client email",
    });
  });
  it("nothing connected -> NONE", () => {
    expect(senderStateFromRows({ replyToEmail: null, agencyGmail: null, greyConnected: false })).toEqual({
      kind: "NONE",
      reason: "Agency sender not connected",
    });
  });
});

describe("senderStatesForAgencies", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    greyOne.mockResolvedValue({ status: "CONNECTED", accountEmail: "grey@x.com" });
  });
  const run = async (n: number) => {
    const ids = Array.from({ length: n }, (_, i) => `a${i}`);
    agencyMany.mockResolvedValue(ids.map((id) => ({ id, replyToEmail: "r@x.com" })));
    connMany.mockResolvedValue(ids.slice(0, 1).map((agencyId) => ({ agencyId, status: "CONNECTED", oauthClientId: "plat-id" })));
    const m = await senderStatesForAgencies(ids);
    const calls = agencyMany.mock.calls.length + connMany.mock.calls.length + greyOne.mock.calls.length;
    return { m, calls };
  };
  it("maps each agency and uses a constant number of queries", async () => {
    const a = await run(3);
    expect(a.m.get("a0")?.kind).toBe("AGENCY_GMAIL");
    expect(a.m.get("a1")?.kind).toBe("GREY_AS_AGENCY");
    jest.clearAllMocks();
    greyOne.mockResolvedValue({ status: "CONNECTED", accountEmail: "grey@x.com" });
    const b = await run(30);
    expect(a.calls).toBe(3);
    expect(b.calls).toBe(3);
  });
  it("empty input does nothing", async () => {
    expect((await senderStatesForAgencies([])).size).toBe(0);
  });
});
