/**
 * @jest-environment node
 */
// Task B4: one neutral Google OAuth client (PLATFORM_GOOGLE_CLIENT_*) for agency
// connections and per-client sign-in links. Grants made on any other OAuth client
// are "reconnect needed". Per-client links store the grant in ClientConnection
// (B2's shape) and never overwrite a CONNECTED one. No real Google calls: the
// token endpoint is mocked.
jest.mock("next/cache", () => ({ revalidatePath: jest.fn() }));
jest.mock("@/lib/auth", () => ({
  auth: jest.fn(),
  agencyAuth: jest.fn(() => Promise.resolve(null)),
  portalAuth: jest.fn(() => Promise.resolve(null)),
}));
jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: {
    // The mailbox guard (E2 review): one transaction under an advisory lock.
    $queryRaw: jest.fn(async () => [{}]),
    $transaction: jest.fn(async (arg: unknown) =>
      typeof arg === "function"
        ? (arg as (tx: unknown) => unknown)(jest.requireMock("@/lib/prisma").default)
        : Promise.all(arg as unknown[]),
    ),
    user: { findUnique: jest.fn() },
    agency: { findUnique: jest.fn() },
    agencyConnection: { findUnique: jest.fn(), findMany: jest.fn(async () => []) },
    platformConnection: { findMany: jest.fn(async () => []) },
    clientAccount: { findUnique: jest.fn() },
    clientConnection: { findUnique: jest.fn(), updateMany: jest.fn(), create: jest.fn() },
    agencySignInLink: { findUnique: jest.fn(), updateMany: jest.fn(), create: jest.fn() },
  },
}));
jest.mock("@/lib/agents/security/crypto", () => ({
  encryptKey: (s: string) => `enc:${s}`,
  decryptKey: (s: string) => s.replace(/^enc:/, ""),
}));
jest.mock("@/lib/agencies/connections", () => ({ saveConnection: jest.fn() }));
jest.mock("@/lib/agencies/google", () => ({ clearAgencyGoogleCache: jest.fn() }));
jest.mock("@/lib/clients/sync-magnet", () => ({ pushAgencyGbpIds: jest.fn(async () => {}) }));

import { GET as connect } from "@/app/api/integrations/google/connect/route";
import { GET as start } from "@/app/api/integrations/google/link/route";
import { GET as callback } from "@/app/api/integrations/google/oauth/callback/route";
import { auth } from "@/lib/auth";
import prisma from "@/lib/prisma";
import { saveConnection } from "@/lib/agencies/connections";
import {
  googleReconnectNeeded,
  signAgencyGoogleState,
  signClientGoogleState,
  verifyClientGoogleState,
} from "../google-oauth";
import { createClientSignInLink, hashSignInToken } from "../sign-in-links";
import { sendClientSignInLink as createClientSignInLinkAction } from "@/actions/data-sources";

const db = prisma as unknown as Record<string, Record<string, jest.Mock>>;
const save = saveConnection as jest.Mock;
const fetchMock = jest.fn();
const ENV = { ...process.env };
const FUTURE = new Date(Date.now() + 86_400_000);

// Two agencies: Magnet (HOUSE) and agency B, each with a client.
const MAGNET = "agency_magnet";
const AGENCY_B = "agency_b";
const CLIENTS: Record<string, { agencyId: string; businessName: string }> = {
  c_magnet: { agencyId: MAGNET, businessName: "Magnet Client Co" },
  c_b: { agencyId: AGENCY_B, businessName: "B Client Co" },
};

function clientLink(over: Record<string, unknown> = {}) {
  return {
    id: "cl1",
    agencyId: AGENCY_B,
    clientAccountId: "c_b",
    service: "GOOGLE_GA",
    managerCustomerId: null,
    usedAt: null,
    cancelledAt: null,
    expiresAt: FUTURE,
    agency: { name: "Agency B", kind: "WHITE_LABEL" },
    clientAccount: { businessName: "B Client Co" },
    ...over,
  };
}

function google(body: Record<string, unknown>, status = 200) {
  fetchMock.mockResolvedValueOnce({ ok: status < 400, status, json: async () => body, text: async () => JSON.stringify(body) });
}
/** An id_token Google would return with `openid email`. */
const idToken = (email: string) =>
  `h.${Buffer.from(JSON.stringify({ email, email_verified: true })).toString("base64url")}.s`;

const cb = (state: string, code = "c") =>
  callback(
    new Request(
      `https://app.test/api/integrations/google/oauth/callback?code=${code}&state=${encodeURIComponent(state)}`,
    ) as never,
  );
const location = (res: Response) => res.headers.get("location") ?? "";

function signedInAs(role: string, id = "u1") {
  (auth as jest.Mock).mockResolvedValue({ user: { id } });
  db.user.findUnique.mockResolvedValue({ role });
}

beforeEach(() => {
  jest.clearAllMocks();
  fetchMock.mockReset();
  global.fetch = fetchMock as unknown as typeof fetch;
  process.env.AUTH_SECRET = "secret";
  process.env.NEXT_PUBLIC_APP_URL = "https://app.test";
  process.env.PLATFORM_GOOGLE_CLIENT_ID = "plat-id";
  process.env.PLATFORM_GOOGLE_CLIENT_SECRET = "plat-secret";
  (auth as jest.Mock).mockResolvedValue(null);
  db.agency.findUnique.mockImplementation(async ({ where }: { where: { id: string } }) =>
    where.id === MAGNET || where.id === AGENCY_B ? { id: where.id, kind: where.id === MAGNET ? "HOUSE" : "WHITE_LABEL" } : null,
  );
  db.clientAccount.findUnique.mockImplementation(async ({ where }: { where: { id: string } }) =>
    CLIENTS[where.id] ? { id: where.id, ...CLIENTS[where.id] } : null,
  );
  db.agencySignInLink.findUnique.mockResolvedValue(clientLink());
  db.agencySignInLink.updateMany.mockResolvedValue({ count: 1 });
  db.agencyConnection.findUnique.mockResolvedValue(null);
  db.clientConnection.findUnique.mockResolvedValue(null);
  db.clientConnection.updateMany.mockResolvedValue({ count: 1 });
  db.clientConnection.create.mockResolvedValue({});
});
afterAll(() => {
  process.env = ENV;
});

describe("connect URLs use the platform client", () => {
  it("an agency's Google connect (Magnet and agency B) sends the platform client id", async () => {
    signedInAs("ADMIN");
    for (const agencyId of [MAGNET, AGENCY_B]) {
      const res = await connect(
        new Request(`https://app.test/api/integrations/google/connect?agencyId=${agencyId}&service=GOOGLE_GMAIL`) as never,
      );
      const url = new URL(location(res));
      expect(url.host).toBe("accounts.google.com");
      expect(url.searchParams.get("client_id")).toBe("plat-id");
    }
  });

  it("a per-client link sends the platform client id and the service's read scope", async () => {
    const res = await start(new Request("https://app.test/api/integrations/google/link?t=tok") as never);
    const url = new URL(location(res));
    expect(url.searchParams.get("client_id")).toBe("plat-id");
    expect(url.searchParams.get("scope")).toContain("analytics.readonly");
    expect(url.searchParams.get("scope")).toContain("email");
    expect(verifyClientGoogleState(url.searchParams.get("state")!)).toEqual({
      clientAccountId: "c_b",
      service: "GOOGLE_GA",
      linkId: "cl1",
    });
  });

  it("refuses when the platform client isn't set up", async () => {
    delete process.env.PLATFORM_GOOGLE_CLIENT_ID;
    signedInAs("ADMIN");
    const agencyRes = await connect(
      new Request(`https://app.test/api/integrations/google/connect?agencyId=${AGENCY_B}&service=GOOGLE_GBP`) as never,
    );
    expect(location(agencyRes)).toContain("google=not_configured");
    const linkRes = await start(new Request("https://app.test/api/integrations/google/link?t=tok") as never);
    expect(location(linkRes)).toContain("/connect/google/done?r=error");
    const made = await createClientSignInLink({ clientAccountId: "c_b", service: "GOOGLE_GA", createdById: "u1" });
    expect(made.ok).toBe(false);
  });

  it("the agency callback stores the platform client id with the grant", async () => {
    signedInAs("ADMIN");
    google({ refresh_token: "rt", access_token: "at", id_token: idToken("ops@b.test") });
    await cb(signAgencyGoogleState({ agencyId: AGENCY_B, service: "GOOGLE_GMAIL", userId: "u1" }));
    expect(save).toHaveBeenCalledWith(
      AGENCY_B,
      "GOOGLE_GMAIL",
      { refreshToken: "rt", accountEmail: "ops@b.test" },
      "ops@b.test",
      "plat-id",
      expect.anything(),
    );
  });
});

describe("reconnect needed", () => {
  it("flags Google grants not made on the platform client", () => {
    expect(googleReconnectNeeded("GOOGLE_GBP", "plat-id")).toBe(false);
    expect(googleReconnectNeeded("GOOGLE_GBP", "magnet-old-client")).toBe(true);
    expect(googleReconnectNeeded("GOOGLE_ADS", null)).toBe(true);
    expect(googleReconnectNeeded("GOOGLE_GA", undefined)).toBe(true);
    // Not a Google login: never flagged here.
    expect(googleReconnectNeeded("WHATSAPP", null)).toBe(false);
    expect(googleReconnectNeeded("CALLRAIL", null)).toBe(false);
  });

  it("a flagged agency login can be replaced through a link (it isn't working)", async () => {
    db.agencySignInLink.findUnique.mockResolvedValue(
      clientLink({ clientAccountId: null, clientAccount: null, agencyId: AGENCY_B, service: "GOOGLE_GBP" }),
    );
    db.agencyConnection.findUnique.mockResolvedValue({ status: "CONNECTED", oauthClientId: "magnet-old-client" });
    const res = await start(new Request("https://app.test/api/integrations/google/link?t=tok") as never);
    expect(new URL(location(res)).host).toBe("accounts.google.com");
  });
});

describe("per-client sign-in link", () => {
  it("creates a link for the client's own agency, storing only the token's hash", async () => {
    const made = await createClientSignInLink({ clientAccountId: "c_b", service: "GOOGLE_GSC", createdById: "u1" });
    if (!made.ok) throw new Error(made.error);
    const data = db.agencySignInLink.create.mock.calls[0][0].data;
    expect(data).toMatchObject({ agencyId: AGENCY_B, clientAccountId: "c_b", service: "GOOGLE_GSC" });
    expect(data.tokenHash).toBe(hashSignInToken(made.token));
    expect(JSON.stringify(data)).not.toContain(made.token);
    // An older open link for the same client and service stops working.
    expect(db.agencySignInLink.updateMany.mock.calls[0][0].where).toMatchObject({
      clientAccountId: "c_b",
      service: "GOOGLE_GSC",
      usedAt: null,
      cancelledAt: null,
    });
  });

  it("only GBP, Ads, GA and Search Console", async () => {
    const made = await createClientSignInLink({ clientAccountId: "c_b", service: "GOOGLE_GMAIL" as never, createdById: "u1" });
    expect(made.ok).toBe(false);
    expect(db.agencySignInLink.create).not.toHaveBeenCalled();
  });

  it("an unticked Analytics box saves nothing and leaves the link open", async () => {
    google({ refresh_token: "client-rt", access_token: "at", id_token: idToken("owner@client.test"), scope: "openid https://www.googleapis.com/auth/userinfo.email" });
    const res = await cb(signClientGoogleState({ clientAccountId: "c_b", service: "GOOGLE_GA", linkId: "cl1" }));
    expect(location(res)).toContain("/connect/google/done?r=missing_scope");
    expect(db.clientConnection.create).not.toHaveBeenCalled();
    expect(db.agencySignInLink.updateMany).not.toHaveBeenCalled(); // not claimed
  });

  it("every box ticked is saved", async () => {
    google({
      refresh_token: "client-rt",
      access_token: "at",
      id_token: idToken("owner@client.test"),
      scope: "openid https://www.googleapis.com/auth/userinfo.email https://www.googleapis.com/auth/analytics.readonly",
    });
    const res = await cb(signClientGoogleState({ clientAccountId: "c_b", service: "GOOGLE_GA", linkId: "cl1" }));
    expect(location(res)).toContain("r=connected");
    expect(db.clientConnection.create).toHaveBeenCalled();
  });

  it("stores the grant in ClientConnection in B2's shape", async () => {
    google({ refresh_token: "client-rt", access_token: "at", id_token: idToken("owner@client.test") });
    const res = await cb(signClientGoogleState({ clientAccountId: "c_b", service: "GOOGLE_GA", linkId: "cl1" }));
    expect(location(res)).toContain("/connect/google/done?r=connected");
    // The token exchange used the platform client.
    expect((fetchMock.mock.calls[0][1].body as URLSearchParams).get("client_id")).toBe("plat-id");
    const data = db.clientConnection.create.mock.calls[0][0].data;
    expect(data).toMatchObject({
      clientAccountId: "c_b",
      service: "GOOGLE_GA",
      status: "CONNECTED",
      accountEmail: "owner@client.test",
      oauthClientId: "plat-id",
    });
    expect(JSON.parse(data.secretsEnc.replace(/^enc:/, ""))).toEqual({
      refreshToken: "client-rt",
      accountEmail: "owner@client.test",
    });
    expect(db.agencySignInLink.updateMany).toHaveBeenCalled(); // claimed
    expect(save).not.toHaveBeenCalled(); // never an agency row
  });

  it("can't overwrite a CONNECTED client login", async () => {
    db.clientConnection.findUnique.mockResolvedValue({ id: "cc1", status: "CONNECTED", oauthClientId: "plat-id" });
    const startRes = await start(new Request("https://app.test/api/integrations/google/link?t=tok") as never);
    expect(location(startRes)).toContain("r=already");
    const res = await cb(signClientGoogleState({ clientAccountId: "c_b", service: "GOOGLE_GA", linkId: "cl1" }));
    expect(location(res)).toContain("r=already");
    expect(fetchMock).not.toHaveBeenCalled();
    expect(db.clientConnection.create).not.toHaveBeenCalled();
    expect(db.clientConnection.updateMany).not.toHaveBeenCalled();
    const made = await createClientSignInLink({ clientAccountId: "c_b", service: "GOOGLE_GA", createdById: "u1" });
    expect(made.ok).toBe(false);
  });

  it("the overwrite guard is in the write too (a CONNECTED row that appears meanwhile stays)", async () => {
    db.clientConnection.findUnique.mockResolvedValue({ id: "cc1", status: "BROKEN", oauthClientId: "plat-id" });
    db.clientConnection.updateMany.mockResolvedValue({ count: 0 });
    google({ refresh_token: "rt", access_token: "at", id_token: idToken("o@c.test") });
    const res = await cb(signClientGoogleState({ clientAccountId: "c_b", service: "GOOGLE_GA", linkId: "cl1" }));
    expect(location(res)).toContain("r=already");
    const where = db.clientConnection.updateMany.mock.calls[0][0].where;
    expect(where).toMatchObject({ clientAccountId: "c_b", service: "GOOGLE_GA" });
    expect(JSON.stringify(where)).toContain("CONNECTED");
  });

  it("replaces a BROKEN client login", async () => {
    db.clientConnection.findUnique.mockResolvedValue({ id: "cc1", status: "BROKEN", oauthClientId: "plat-id" });
    google({ refresh_token: "rt2", access_token: "at", id_token: idToken("o@c.test") });
    const res = await cb(signClientGoogleState({ clientAccountId: "c_b", service: "GOOGLE_GA", linkId: "cl1" }));
    expect(location(res)).toContain("r=connected");
    const { data } = db.clientConnection.updateMany.mock.calls[0][0];
    expect(data).toMatchObject({ status: "CONNECTED", lastError: null, oauthClientId: "plat-id" });
  });

  it("refuses an expired link", async () => {
    db.agencySignInLink.findUnique.mockResolvedValue(clientLink({ expiresAt: new Date(Date.now() - 1000) }));
    expect(location(await start(new Request("https://app.test/api/integrations/google/link?t=tok") as never))).toContain("r=expired");
    const res = await cb(signClientGoogleState({ clientAccountId: "c_b", service: "GOOGLE_GA", linkId: "cl1" }));
    expect(location(res)).toContain("r=expired");
    expect(fetchMock).not.toHaveBeenCalled();
    expect(db.clientConnection.create).not.toHaveBeenCalled();
  });

  it("refuses a used link, and saves nothing when another tab used it first", async () => {
    db.agencySignInLink.findUnique.mockResolvedValue(clientLink({ usedAt: new Date() }));
    expect(location(await cb(signClientGoogleState({ clientAccountId: "c_b", service: "GOOGLE_GA", linkId: "cl1" })))).toContain(
      "r=expired",
    );
    db.agencySignInLink.findUnique.mockResolvedValue(clientLink());
    db.agencySignInLink.updateMany.mockResolvedValue({ count: 0 });
    google({ refresh_token: "rt", access_token: "at", id_token: idToken("o@c.test") });
    expect(location(await cb(signClientGoogleState({ clientAccountId: "c_b", service: "GOOGLE_GA", linkId: "cl1" })))).toContain(
      "r=expired",
    );
    expect(db.clientConnection.create).not.toHaveBeenCalled();
  });
});

describe("tenant isolation", () => {
  it("agency B's user can't create a link for Magnet's client", async () => {
    const made = await createClientSignInLink({
      clientAccountId: "c_magnet",
      service: "GOOGLE_GA",
      createdById: "agency-b-user",
      actorAgencyId: AGENCY_B,
    });
    expect(made.ok).toBe(false);
    expect(db.agencySignInLink.create).not.toHaveBeenCalled();
    // …while the same check passes for its own client.
    const own = await createClientSignInLink({
      clientAccountId: "c_b",
      service: "GOOGLE_GA",
      createdById: "agency-b-user",
      actorAgencyId: AGENCY_B,
    });
    expect(own.ok).toBe(true);
  });

  it("the team action refuses agency (and client) users", async () => {
    signedInAs("AGENCY", "agency-b-user");
    await expect(createClientSignInLinkAction("c_magnet", "GOOGLE_GA")).rejects.toThrow("Forbidden");
    signedInAs("CLIENT", "client-user");
    await expect(createClientSignInLinkAction("c_b", "GOOGLE_GA")).rejects.toThrow("Forbidden");
    expect(db.agencySignInLink.create).not.toHaveBeenCalled();
  });

  it("a link for agency B's client can't store a grant on Magnet's client", async () => {
    // State names Magnet's client, but the link it's bound to is for B's client.
    google({ refresh_token: "rt", access_token: "at", id_token: idToken("o@c.test") });
    const res = await cb(signClientGoogleState({ clientAccountId: "c_magnet", service: "GOOGLE_GA", linkId: "cl1" }));
    expect(location(res)).toContain("r=expired");
    expect(db.clientConnection.create).not.toHaveBeenCalled();
    expect(db.clientConnection.updateMany).not.toHaveBeenCalled();
  });
});

describe("OAuth state is bound to the link", () => {
  it("refuses a tampered state", async () => {
    const good = signClientGoogleState({ clientAccountId: "c_b", service: "GOOGLE_GA", linkId: "cl1" });
    const [payload] = good.split(".");
    const forged = `${payload}.${"A".repeat(43)}`;
    const res = await cb(forged);
    expect(res.status).toBe(400);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("refuses a state for another link id or service", async () => {
    // The lookup is by the state's link id; that id's row is for another service.
    db.agencySignInLink.findUnique.mockResolvedValue(clientLink({ id: "other-link", service: "GOOGLE_GSC" }));
    const res = await cb(signClientGoogleState({ clientAccountId: "c_b", service: "GOOGLE_GA", linkId: "other-link" }));
    expect(location(res)).toContain("r=expired");
    expect(db.clientConnection.create).not.toHaveBeenCalled();
  });

  it("an agency-flow state can't be replayed as a client link (and vice versa)", () => {
    const agencyState = signAgencyGoogleState({ agencyId: AGENCY_B, service: "GOOGLE_GBP", userId: "link:cl1" });
    expect(verifyClientGoogleState(agencyState)).toBeNull();
  });

  it("a client-link state is refused when the link was cancelled", async () => {
    db.agencySignInLink.findUnique.mockResolvedValue(clientLink({ cancelledAt: new Date() }));
    const res = await cb(signClientGoogleState({ clientAccountId: "c_b", service: "GOOGLE_GA", linkId: "cl1" }));
    expect(location(res)).toContain("r=expired");
  });

  it("the agency-link callback refuses a per-client link row", async () => {
    // An agency-purpose state that names a client link id must not write an agency row.
    db.agencySignInLink.findUnique.mockResolvedValue(clientLink({ service: "GOOGLE_GBP" }));
    google({ refresh_token: "rt", access_token: "at" });
    const res = await cb(signAgencyGoogleState({ agencyId: AGENCY_B, service: "GOOGLE_GBP", userId: "link:cl1" }));
    expect(location(res)).toContain("r=expired");
    expect(save).not.toHaveBeenCalled();
  });
});
