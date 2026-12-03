/**
 * @jest-environment node
 */
// Which login a source is fetched with (tool:analytics gate, the one Google
// resolver, agency connections for CallRail/Meta, the HighLevel install) and how
// a second 401 marks it BROKEN through the existing mechanism.
const state: {
  clients: Record<string, { agencyId: string; callrailAccountId: string | null; agency: { kind: string; features: string[] } }>;
  agencyConns: Record<string, { id: string; status: string }>;
  ghl: Set<string>;
} = { clients: {}, agencyConns: {}, ghl: new Set() };

jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: {
    clientAccount: { findUnique: jest.fn(async ({ where }: { where: { id: string } }) => state.clients[where.id] ?? null) },
    agencyConnection: {
      findUnique: jest.fn(
        async ({ where }: { where: { agencyId_service: { agencyId: string; service: string } } }) =>
          state.agencyConns[`${where.agencyId_service.agencyId}:${where.agencyId_service.service}`] ?? null,
      ),
      updateMany: jest.fn(async () => ({ count: 1 })),
    },
    clientConnection: { updateMany: jest.fn(async () => ({ count: 1 })) },
    ghlLocation: {
      findUnique: jest.fn(async ({ where }: { where: { locationId: string } }) =>
        state.ghl.has(where.locationId) ? { locationId: where.locationId } : null,
      ),
      update: jest.fn(async () => ({})),
    },
  },
}));
jest.mock("@/lib/agencies/connections", () => {
  class AgencyConnectionError extends Error {}
  return {
    AgencyConnectionError,
    getConnectionSecrets: jest.fn(async (_a: string, service: string) =>
      service === "CALLRAIL" ? { apiKey: "cr-key" } : { userToken: "meta-token" },
    ),
    markConnectionBroken: jest.fn(async () => true),
  };
});
jest.mock("@/lib/platform/connections", () => ({ markPlatformConnectionBroken: jest.fn(async () => true) }));
jest.mock("@/lib/platform/client-login", () => {
  class ClientLoginError extends Error {
    constructor(
      public code: string,
      public service: string,
      public step: string | null = null,
    ) {
      super(`${service} ${code}`);
    }
  }
  return {
    ClientLoginError,
    resolveClientLogin: jest.fn(),
    forgetClientLogin: jest.fn(async () => {}),
    dropClientLoginToken: jest.fn(),
  };
});

import prisma from "@/lib/prisma";
import { markConnectionBroken } from "@/lib/agencies/connections";
import { markPlatformConnectionBroken } from "@/lib/platform/connections";
import { forgetClientLogin, resolveClientLogin } from "@/lib/platform/client-login";
import { markFetchLoginBroken, refreshFetchLogin, resolveFetchLogin } from "../login";
import { SourceAccessError, SourceLoginError } from "../types";
import { googleLogin, source } from "./fixture";

const resolve = resolveClientLogin as jest.Mock;
const ON = { kind: "WHITE_LABEL", features: ["tool:analytics", "tool:gbp", "tool:lsa"] };
const OFF = { kind: "WHITE_LABEL", features: ["tool:gbp", "tool:lsa"] };

beforeEach(() => {
  jest.clearAllMocks();
  state.clients = {
    c_a: { agencyId: "agency_a", callrailAccountId: "ACC1", agency: ON },
    c_off: { agencyId: "agency_off", callrailAccountId: "ACC2", agency: OFF },
    c_magnet: { agencyId: "agency_magnet", callrailAccountId: null, agency: { kind: "HOUSE", features: [] } },
    c_magnet_on: { agencyId: "agency_magnet", callrailAccountId: null, agency: { kind: "HOUSE", features: ["tool:analytics"] } },
  };
  state.agencyConns = {
    "agency_a:CALLRAIL": { id: "conn_cr_a", status: "CONNECTED" },
    "agency_a:META": { id: "conn_meta_a", status: "CONNECTED" },
  };
  state.ghl = new Set(["loc_a"]);
  resolve.mockImplementation(async () => googleLogin("tok"));
});

const codeOf = (p: Promise<unknown>) => p.then(() => "ok", (e: { code?: string }) => e.code ?? String(e));

describe("tool:analytics", () => {
  it.each(["GOOGLE_GSC", "GOOGLE_GA", "GOOGLE_ADS", "GOOGLE_GBP", "FACEBOOK_ADS", "CALLRAIL", "GHL"] as const)(
    "%s: an agency without it gets feature_off and no login is read",
    async (kind) => {
      expect(await codeOf(resolveFetchLogin(source(kind, "x", { clientAccountId: "c_off" })))).toBe("feature_off");
      expect(resolve).not.toHaveBeenCalled();
      expect(prisma.agencyConnection.findUnique).not.toHaveBeenCalled();
      expect(prisma.ghlLocation.findUnique).not.toHaveBeenCalled();
    },
  );

  it("Magnet (HOUSE) needs the key like every agency (no house exemption)", async () => {
    expect(await codeOf(resolveFetchLogin(source("GOOGLE_GSC", "s", { clientAccountId: "c_magnet" })))).toBe("feature_off");
    expect(await codeOf(resolveFetchLogin(source("GOOGLE_GSC", "s", { clientAccountId: "c_magnet_on" })))).toBe("ok");
  });
});

describe("Google sources", () => {
  it("use the one resolver for the source's client and service", async () => {
    const l = await resolveFetchLogin(source("GOOGLE_GA", "123"));
    expect(resolve).toHaveBeenCalledWith("c_a", "GOOGLE_GA");
    expect(l.credentialKey).toBe("GREY:pc1");
  });

  it("a grey Ads id runs only once its link is ACTIVE", async () => {
    resolve.mockResolvedValue(googleLogin("tok", "GREY:pc1"));
    expect(await codeOf(resolveFetchLogin(source("GOOGLE_ADS", "1234567890", { linkStatus: "PENDING" })))).toBe("not_connected");
    expect(await codeOf(resolveFetchLogin(source("GOOGLE_ADS", "1234567890", { linkStatus: "ACTIVE" })))).toBe("ok");
    resolve.mockResolvedValue({ ...googleLogin("tok", "AGENCY:ag1"), kind: "AGENCY" });
    expect(await codeOf(resolveFetchLogin(source("GOOGLE_ADS", "1234567890", { linkStatus: null })))).toBe("ok");
  });

  it("refresh drops the cached tokens and resolves again", async () => {
    await refreshFetchLogin(source("GOOGLE_GSC", "s"), googleLogin("old"));
    expect(forgetClientLogin).toHaveBeenCalledWith("c_a", "GOOGLE_GSC");
    expect(resolve).toHaveBeenCalledWith("c_a", "GOOGLE_GSC");
  });

  it("a second 401 on the client's own login marks that client's connection BROKEN (it serves only this client)", async () => {
    const err = await markFetchLoginBroken(source("GOOGLE_GSC", "s"), googleLogin("t", "CLIENT:cc1"));
    expect((err as { code?: string }).code).toBe("broken");
    expect((prisma.clientConnection as unknown as { updateMany: jest.Mock }).updateMany).toHaveBeenCalledWith({
      where: { id: "cc1", status: "CONNECTED" },
      data: { status: "BROKEN", lastError: expect.any(String) },
    });
    expect(markPlatformConnectionBroken).not.toHaveBeenCalled();
  });

  // Phase C review I-4: a 401 on one client's property after a successful
  // refresh says nothing about the grant; the shared grey (or agency) login is
  // marked BROKEN only when its refresh fails with invalid_grant (the resolver).
  it.each(["GREY:pc1", "AGENCY:ag1"])("a second 401 on the shared %s login fails only this source", async (credentialKey) => {
    const err = await markFetchLoginBroken(source("GOOGLE_GSC", "s"), googleLogin("t", credentialKey));
    expect(err).toBeInstanceOf(SourceAccessError);
    expect((err as SourceAccessError).code).toBe("access_denied");
    expect(markPlatformConnectionBroken).not.toHaveBeenCalled();
    expect(prisma.agencyConnection.updateMany).not.toHaveBeenCalled();
    expect((prisma.clientConnection as unknown as { updateMany: jest.Mock }).updateMany).not.toHaveBeenCalled();
  });
});

describe("agency connections", () => {
  it("CallRail uses the agency's own key and the client's CallRail account", async () => {
    expect(await resolveFetchLogin(source("CALLRAIL", "COM1"))).toEqual({
      kind: "CALLRAIL",
      agencyId: "agency_a",
      apiKey: "cr-key",
      accountId: "ACC1",
      credentialKey: "CALLRAIL:conn_cr_a",
    });
  });

  it("Meta uses the agency's own login", async () => {
    expect(await resolveFetchLogin(source("FACEBOOK_ADS", "999"))).toEqual({
      kind: "META",
      agencyId: "agency_a",
      userToken: "meta-token",
      credentialKey: "META:conn_meta_a",
    });
  });

  it("no connection → not_connected; a BROKEN one → broken (no fallback)", async () => {
    delete state.agencyConns["agency_a:META"];
    expect(await codeOf(resolveFetchLogin(source("FACEBOOK_ADS", "999")))).toBe("not_connected");
    state.agencyConns["agency_a:CALLRAIL"].status = "BROKEN";
    expect(await codeOf(resolveFetchLogin(source("CALLRAIL", "COM1")))).toBe("broken");
  });

  it("only the client's own agency's connection is read", async () => {
    state.clients.c_b = { agencyId: "agency_b", callrailAccountId: "ACC9", agency: ON };
    expect(await codeOf(resolveFetchLogin(source("CALLRAIL", "COM1", { clientAccountId: "c_b", agencyId: "agency_a" })))).toBe(
      "not_connected",
    );
    expect(prisma.agencyConnection.findUnique).toHaveBeenCalledWith(
      expect.objectContaining({ where: { agencyId_service: { agencyId: "agency_b", service: "CALLRAIL" } } }),
    );
  });

  it("a second 401 marks the agency's CallRail / Meta connection BROKEN", async () => {
    const err = await markFetchLoginBroken(source("CALLRAIL", "COM1"), {
      kind: "CALLRAIL",
      agencyId: "agency_a",
      apiKey: "k",
      accountId: "ACC1",
      credentialKey: "CALLRAIL:conn_cr_a",
    });
    expect(err).toBeInstanceOf(SourceLoginError);
    expect(markConnectionBroken).toHaveBeenCalledWith("agency_a", "CALLRAIL", expect.any(String));
  });

  it("HighLevel: the location's install; missing → not_connected; refresh forces a token refresh", async () => {
    expect(await resolveFetchLogin(source("GHL", "loc_a"))).toEqual({ kind: "GHL", locationId: "loc_a", credentialKey: "GHL:loc_a" });
    expect(await codeOf(resolveFetchLogin(source("GHL", "loc_zz")))).toBe("not_connected");
    await refreshFetchLogin(source("GHL", "loc_a"), { kind: "GHL", locationId: "loc_a", credentialKey: "GHL:loc_a" });
    expect(prisma.ghlLocation.update).toHaveBeenCalledWith({ where: { locationId: "loc_a" }, data: { tokenExpiresAt: new Date(0) } });
  });
});
