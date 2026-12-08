/**
 * @jest-environment node
 */
// Data sources card actions (task B5): team roles only, the picker runs on the
// resolved login, an id owned by another client is refused, and "Send sign-in
// link" emails nobody.
jest.mock("next/cache", () => ({ revalidatePath: jest.fn() }));
jest.mock("next/navigation", () => ({
  redirect: jest.fn(() => {
    throw new Error("NEXT_REDIRECT");
  }),
}));
jest.mock("@/lib/auth", () => ({ auth: jest.fn() }));
jest.mock("@/lib/prisma", () => {
  const db = {
    user: { findUnique: jest.fn() },
    clientAccount: { findUnique: jest.fn(), update: jest.fn() },
    clientDataSource: { findMany: jest.fn(), upsert: jest.fn() },
    agencyGoogleLogin: { findMany: jest.fn(async () => []), findUnique: jest.fn() },
    clientConnection: { findMany: jest.fn(async () => []), deleteMany: jest.fn() },
    clientDataSourceId: {
      findFirst: jest.fn(),
      findMany: jest.fn(),
      create: jest.fn(),
      update: jest.fn(),
      updateMany: jest.fn(),
    },
    $transaction: jest.fn(),
  };
  db.$transaction.mockImplementation(async (fn: (tx: unknown) => unknown) => fn(db));
  return { __esModule: true, default: db };
});
jest.mock("@/lib/platform/client-login", () => {
  const actual = jest.requireActual("@/lib/platform/client-login");
  return { ...actual, resolveClientLogin: jest.fn(), checkClientLogin: jest.fn() };
});
jest.mock("@/lib/gbp/api", () => ({ listClientLocations: jest.fn() }));
jest.mock("@/lib/agencies/google", () => ({ clearAgencyGoogleCache: jest.fn() }));
jest.mock("@/lib/platform-health/after-fix", () => ({
  ...jest.requireActual("@/lib/platform-health/after-fix"),
  reconcileAfterFix: jest.fn(async () => {}),
}));
jest.mock("@/lib/agencies/sign-in-links", () => ({
  createClientSignInLink: jest.fn(),
  signInLinkUrl: (t: string) => `https://app.example/connect/google/${t}`,
}));
jest.mock("@/lib/platform/ads-link", () => {
  const actual = jest.requireActual("@/lib/platform/ads-link");
  return { ...actual, sendAdsLinkRequest: jest.fn(), getAdsLinkStatus: jest.fn() };
});
jest.mock("@/lib/email", () => ({ sendEmail: jest.fn() }));
jest.mock("@/lib/gmail", () => ({ sendEmailViaGmail: jest.fn() }));
jest.mock("@/lib/email-replies/queue", () => ({ emailReplyQueue: { add: jest.fn() } }));

import { google } from "googleapis";
import prisma from "@/lib/prisma";
import { auth } from "@/lib/auth";
import { revalidatePath } from "next/cache";
import { ClientLoginError, checkClientLogin, resolveClientLogin } from "@/lib/platform/client-login";
import { listClientLocations } from "@/lib/gbp/api";
import { createClientSignInLink } from "@/lib/agencies/sign-in-links";
import { sendAdsLinkRequest } from "@/lib/platform/ads-link";
import { OutboundBlockedError } from "@/lib/platform/outbound";
import { sendEmail } from "@/lib/email";
import { sendEmailViaGmail } from "@/lib/gmail";
import { emailReplyQueue } from "@/lib/email-replies/queue";
import {
  disconnectClientLogin,
  getDataSources,
  getAdsLinkStatusAction,
  listVisibleProperties,
  sendAdsLinkRequestAction,
  sendClientSignInLink,
  setDataSourceIds,
  setAgencyLogin,
  setPinned,
} from "@/actions/data-sources";

const db = prisma as unknown as {
  user: { findUnique: jest.Mock };
  clientAccount: { findUnique: jest.Mock; update: jest.Mock };
  clientDataSource: { findMany: jest.Mock; upsert: jest.Mock };
  agencyGoogleLogin: { findMany: jest.Mock; findUnique: jest.Mock };
  clientConnection: { findMany: jest.Mock; deleteMany: jest.Mock };
  clientDataSourceId: { findFirst: jest.Mock; findMany: jest.Mock; create: jest.Mock; update: jest.Mock; updateMany: jest.Mock };
};
const authMock = auth as jest.Mock;
const resolve = resolveClientLogin as jest.Mock;
const fetchMock = jest.fn();

function signInAs(role: string | null) {
  if (role === null) {
    // Agency staff: auth() is null for them (they use agencyAuth()).
    authMock.mockResolvedValue(null);
    return;
  }
  authMock.mockResolvedValue({ user: { id: `B5_user_${role}` } });
  db.user.findUnique.mockResolvedValue({ role });
}

function loginWith(token: string, kind: "CLIENT" | "AGENCY" | "GREY") {
  const a = new google.auth.OAuth2();
  a.setCredentials({ access_token: token });
  return { kind, auth: a, credentialKey: `${kind}:row` };
}

beforeEach(() => {
  jest.clearAllMocks();
  global.fetch = fetchMock as unknown as typeof fetch;
  db.clientAccount.findUnique.mockResolvedValue({ id: "B5_client_a", agencyId: "B5_agency_a" });
  db.clientDataSource.upsert.mockResolvedValue({ id: "B5_src" });
  db.clientDataSourceId.findFirst.mockResolvedValue(null);
  db.clientDataSourceId.findMany.mockResolvedValue([]);
});

describe("team roles only", () => {
  const calls: [string, () => Promise<unknown>][] = [
    ["getDataSources", () => getDataSources("B5_client_a")],
    ["listVisibleProperties", () => listVisibleProperties("B5_client_a", "GOOGLE_GA")],
    ["setDataSourceIds", () => setDataSourceIds("B5_client_a", "GOOGLE_GA", [{ id: "123" }])],
    ["setPinned", () => setPinned("B5_client_a", "GOOGLE_GA", "GREY")],
    ["setAgencyLogin", () => setAgencyLogin("B5_client_a", "GOOGLE_GA", "agl_a1")],
    ["sendClientSignInLink", () => sendClientSignInLink("B5_client_a", "GOOGLE_GA")],
    ["sendAdsLinkRequestAction", () => sendAdsLinkRequestAction("B5_client_a", "1234567890")],
    ["getAdsLinkStatusAction", () => getAdsLinkStatusAction("B5_client_a", "1234567890")],
    ["disconnectClientLogin", () => disconnectClientLogin("B5_client_a", "GOOGLE_GA")],
  ];

  it.each(calls)("%s refuses an agency user (no team session)", async (_name, call) => {
    signInAs(null);
    await expect(call()).rejects.toThrow();
    expect(resolve).not.toHaveBeenCalled();
    expect(db.clientDataSource.upsert).not.toHaveBeenCalled();
    expect(createClientSignInLink).not.toHaveBeenCalled();
    expect(sendAdsLinkRequest).not.toHaveBeenCalled();
  });

  it.each(calls)("%s refuses a CLIENT user", async (_name, call) => {
    signInAs("CLIENT");
    await expect(call()).rejects.toThrow(/Forbidden/);
    expect(resolve).not.toHaveBeenCalled();
    expect(db.clientDataSource.upsert).not.toHaveBeenCalled();
    expect(createClientSignInLink).not.toHaveBeenCalled();
  });

  it("a role AGENCY user with a session is refused too", async () => {
    signInAs("AGENCY");
    await expect(setPinned("B5_client_a", "GOOGLE_GA", "GREY")).rejects.toThrow(/Forbidden/);
    expect(db.clientDataSource.upsert).not.toHaveBeenCalled();
  });
});

describe("listVisibleProperties", () => {
  beforeEach(() => signInAs("MANAGER"));

  it("lists GA properties with the resolved login's token", async () => {
    resolve.mockResolvedValue(loginWith("B5_grey_token", "GREY"));
    fetchMock.mockResolvedValueOnce({
      ok: true,
      json: async () => ({
        accountSummaries: [{ displayName: "Acct", propertySummaries: [{ property: "properties/987", displayName: "Site" }] }],
      }),
    });
    const r = await listVisibleProperties("B5_client_a", "GOOGLE_GA");
    expect(resolve).toHaveBeenCalledWith("B5_client_a", "GOOGLE_GA");
    expect(fetchMock.mock.calls[0][0]).toContain("analyticsadmin.googleapis.com");
    expect(fetchMock.mock.calls[0][1].headers.Authorization).toBe("Bearer B5_grey_token");
    expect(r).toEqual({ ok: true, kind: "GREY", items: [{ id: "987", label: "Acct · Site", takenByOtherClient: false, match: null }] });
  });

  it("lists Search Console sites on the agency's own login", async () => {
    resolve.mockResolvedValue(loginWith("B5_agency_token", "AGENCY"));
    fetchMock.mockResolvedValueOnce({
      ok: true,
      json: async () => ({
        siteEntry: [
          { siteUrl: "sc-domain:b5.example", permissionLevel: "siteRestrictedUser" },
          { siteUrl: "https://nope.example/", permissionLevel: "siteUnverifiedUser" },
        ],
      }),
    });
    const r = await listVisibleProperties("B5_client_a", "GOOGLE_GSC");
    expect(fetchMock.mock.calls[0][1].headers.Authorization).toBe("Bearer B5_agency_token");
    expect(r).toEqual({ ok: true, kind: "AGENCY", items: [{ id: "sc-domain:b5.example", label: "sc-domain:b5.example", takenByOtherClient: false, match: null }] });
  });

  it("lists Ads accounts under the resolved manager", async () => {
    resolve.mockResolvedValue({ ...loginWith("B5_grey_token", "GREY"), developerToken: "dev", managerCustomerId: "5550001111" });
    fetchMock.mockResolvedValueOnce({
      ok: true,
      json: async () => ({ results: [{ customerClient: { id: "1112223333", descriptiveName: "B5 Plumbing" } }] }),
    });
    const r = await listVisibleProperties("B5_client_a", "GOOGLE_ADS");
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toContain("/customers/5550001111/googleAds:search");
    expect(init.headers["login-customer-id"]).toBe("5550001111");
    expect(init.headers.Authorization).toBe("Bearer B5_grey_token");
    expect(r).toEqual({ ok: true, kind: "GREY", items: [{ id: "1112223333", label: "B5 Plumbing", takenByOtherClient: false, match: null }] });
  });

  it("lists GBP locations for the client (bare location ids)", async () => {
    resolve.mockResolvedValue(loginWith("B5_client_token", "CLIENT"));
    (listClientLocations as jest.Mock).mockResolvedValue([
      { name: "accounts/1/locations/555", title: "B5 Shop", address: "1 Main St" },
    ]);
    const r = await listVisibleProperties("B5_client_a", "GOOGLE_GBP");
    expect(listClientLocations).toHaveBeenCalledWith("B5_client_a");
    expect(r).toEqual({ ok: true, kind: "CLIENT", items: [{ id: "555", label: "B5 Shop · 1 Main St", takenByOtherClient: false, match: null }] });
  });

  it("marks ids another client already has, without naming it", async () => {
    resolve.mockResolvedValue(loginWith("B5_grey_token", "GREY"));
    fetchMock.mockResolvedValueOnce({
      ok: true,
      json: async () => ({
        accountSummaries: [{ propertySummaries: [{ property: "properties/1", displayName: "Mine" }, { property: "properties/2", displayName: "Theirs" }] }],
      }),
    });
    db.clientDataSourceId.findMany.mockResolvedValueOnce([{ externalId: "2" }]);
    const r = await listVisibleProperties("B5_client_a", "GOOGLE_GA");
    expect(db.clientDataSourceId.findMany).toHaveBeenCalledWith({
      where: { service: "GOOGLE_GA", externalId: { in: ["1", "2"] }, dataSource: { clientAccountId: { not: "B5_client_a" } } },
      select: { externalId: true },
    });
    expect(r).toEqual({
      ok: true,
      kind: "GREY",
      items: [
        { id: "1", label: "Mine", takenByOtherClient: false, match: null },
        { id: "2", label: "Theirs", takenByOtherClient: true, match: null },
      ],
    });
  });

  it("reports the resolver's error instead of calling Google", async () => {
    resolve.mockRejectedValue(new ClientLoginError("broken", "GOOGLE_GA", "AGENCY"));
    const r = await listVisibleProperties("B5_client_a", "GOOGLE_GA");
    expect(r).toEqual({ ok: false, code: "broken", error: expect.stringMatching(/reconnect/i) });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("setDataSourceIds", () => {
  beforeEach(() => signInAs("ADMIN"));

  it("saving ids re-checks the client's health problems at once (final review I3)", async () => {
    const { reconcileAfterFix } = jest.requireMock("@/lib/platform-health/after-fix") as { reconcileAfterFix: jest.Mock };
    reconcileAfterFix.mockClear();
    expect(await setDataSourceIds("B5_client_a", "GOOGLE_GA", [{ id: "properties/987" }])).toEqual({ ok: true });
    expect(reconcileAfterFix).toHaveBeenCalledWith([
      { part: "logins", clientAccountId: "B5_client_a" },
      { part: "analytics", clientAccountId: "B5_client_a" },
    ]);
  });

  it("refuses an id owned by another client, writing nothing", async () => {
    db.clientDataSourceId.findFirst.mockResolvedValue({ externalId: "987" });
    const r = await setDataSourceIds("B5_client_a", "GOOGLE_GA", [{ id: "properties/987" }]);
    expect(r).toEqual({ ok: false, error: "Analytics property 987 already belongs to another client" });
    expect(db.clientDataSource.upsert).not.toHaveBeenCalled();
    expect(db.clientDataSourceId.create).not.toHaveBeenCalled();
    expect(revalidatePath).not.toHaveBeenCalled();
  });

  it("writes through syncClientDataSourceIds, keeps labels and revalidates", async () => {
    const r = await setDataSourceIds("B5_client_a", "GOOGLE_GA", [{ id: "properties/987", label: "Acct · Site" }]);
    expect(r).toEqual({ ok: true });
    expect(db.clientDataSource.upsert).toHaveBeenCalledWith(
      expect.objectContaining({ where: { clientAccountId_service: { clientAccountId: "B5_client_a", service: "GOOGLE_GA" } } }),
    );
    expect(db.clientDataSourceId.create).toHaveBeenCalledWith({
      data: { dataSourceId: "B5_src", service: "GOOGLE_GA", externalId: "987" },
    });
    expect(db.clientDataSourceId.updateMany).toHaveBeenCalledWith({
      where: { service: "GOOGLE_GA", externalId: "987", dataSource: { clientAccountId: "B5_client_a" } },
      data: { label: "Acct · Site" },
    });
    expect(revalidatePath).toHaveBeenCalled();
  });

  it("mirrors GBP ids into the legacy column the client form still edits", async () => {
    await setDataSourceIds("B5_client_a", "GOOGLE_GBP", [{ id: "accounts/1/locations/555" }, { id: "556" }]);
    expect(db.clientAccount.update).toHaveBeenCalledWith({
      where: { id: "B5_client_a" },
      data: { gbpLocationIds: "555,556" },
    });
  });

  it("refuses an unknown client", async () => {
    db.clientAccount.findUnique.mockResolvedValue(null);
    const r = await setDataSourceIds("B5_nope", "GOOGLE_GA", [{ id: "1" }]);
    expect(r).toEqual({ ok: false, error: "Client not found" });
    expect(db.clientDataSource.upsert).not.toHaveBeenCalled();
  });
});

describe("setPinned", () => {
  beforeEach(() => signInAs("MANAGER"));

  it("stores the pin and clears it with null", async () => {
    expect(await setPinned("B5_client_a", "GOOGLE_GBP", "AGENCY")).toEqual({ ok: true });
    expect(db.clientDataSource.upsert).toHaveBeenCalledWith({
      where: { clientAccountId_service: { clientAccountId: "B5_client_a", service: "GOOGLE_GBP" } },
      create: { clientAccountId: "B5_client_a", service: "GOOGLE_GBP", pinned: "AGENCY" },
      update: { pinned: "AGENCY", agencyLoginId: null },
      select: { id: true },
    });
    await setPinned("B5_client_a", "GOOGLE_GBP", null);
    expect(db.clientDataSource.upsert.mock.calls[1][0].update).toEqual({ pinned: null, agencyLoginId: null });
    expect(revalidatePath).toHaveBeenCalled();
  });

  it("refuses a pin that isn't a login kind", async () => {
    const r = await setPinned("B5_client_a", "GOOGLE_GBP", "HOUSE" as never);
    expect(r.ok).toBe(false);
    expect(db.clientDataSource.upsert).not.toHaveBeenCalled();
  });
});

describe("setAgencyLogin", () => {
  const ENV = { ...process.env };
  beforeEach(() => {
    signInAs("MANAGER");
    process.env.PLATFORM_GOOGLE_CLIENT_ID = "plat-id";
    process.env.PLATFORM_GOOGLE_CLIENT_SECRET = "plat-secret";
    db.agencyGoogleLogin.findUnique.mockImplementation(async ({ where }: { where: { id: string } }) =>
      ({
        agl_a1: { id: "agl_a1", agencyId: "B5_agency_a", status: "CONNECTED", oauthClientId: "plat-id" },
        agl_broken: { id: "agl_broken", agencyId: "B5_agency_a", status: "BROKEN", oauthClientId: "plat-id" },
        agl_old: { id: "agl_old", agencyId: "B5_agency_a", status: "CONNECTED", oauthClientId: "old-client" },
        agl_b1: { id: "agl_b1", agencyId: "B5_agency_b", status: "CONNECTED", oauthClientId: "plat-id" },
      })[where.id] ?? null,
    );
  });
  afterAll(() => {
    process.env = ENV;
  });

  it.each(["GOOGLE_GA", "GOOGLE_GSC"] as const)("ties %s to one of the client's agency's working reporting logins, replacing any pin", async (service) => {
    expect(await setAgencyLogin("B5_client_a", service, "agl_a1")).toEqual({ ok: true });
    expect(db.clientDataSource.upsert).toHaveBeenCalledWith({
      where: { clientAccountId_service: { clientAccountId: "B5_client_a", service } },
      create: { clientAccountId: "B5_client_a", service, agencyLoginId: "agl_a1" },
      update: { agencyLoginId: "agl_a1", pinned: null },
      select: { id: true },
    });
    expect(revalidatePath).toHaveBeenCalled();
  });

  it.each([
    ["another agency's login", "agl_b1"],
    ["a login that doesn't exist", "agl_nope"],
  ])("refuses %s and names nothing", async (_what, id) => {
    expect(await setAgencyLogin("B5_client_a", "GOOGLE_GA", id)).toEqual({ ok: false, error: "Login not found" });
    expect(db.clientDataSource.upsert).not.toHaveBeenCalled();
  });

  it.each(["agl_broken", "agl_old"])("refuses a login that needs signing in again (%s)", async (id) => {
    const r = await setAgencyLogin("B5_client_a", "GOOGLE_GSC", id);
    expect(r).toEqual({ ok: false, error: expect.stringMatching(/sign/i) });
    expect(db.clientDataSource.upsert).not.toHaveBeenCalled();
  });

  it.each(["GOOGLE_GBP", "GOOGLE_ADS"] as const)("refuses %s (they use the agency's own connection)", async (service) => {
    const r = await setAgencyLogin("B5_client_a", service, "agl_a1");
    expect(r.ok).toBe(false);
    expect(db.clientDataSource.upsert).not.toHaveBeenCalled();
  });

  it("refuses an unknown client", async () => {
    db.clientAccount.findUnique.mockResolvedValue(null);
    expect(await setAgencyLogin("B5_nope", "GOOGLE_GA", "agl_a1")).toEqual({ ok: false, error: "Client not found" });
    expect(db.clientDataSource.upsert).not.toHaveBeenCalled();
  });
});

describe("sendClientSignInLink", () => {
  beforeEach(() => signInAs("MEMBER"));

  it("creates the link and returns it for the team to pass on; no email is sent or queued", async () => {
    const expiresAt = new Date("2026-12-09T00:00:00Z");
    (createClientSignInLink as jest.Mock).mockResolvedValue({ ok: true, token: "B5_tok", expiresAt });
    const r = await sendClientSignInLink("B5_client_a", "GOOGLE_GSC");
    expect(createClientSignInLink).toHaveBeenCalledWith({
      clientAccountId: "B5_client_a",
      service: "GOOGLE_GSC",
      createdById: "B5_user_MEMBER",
    });
    expect(r).toEqual({ ok: true, url: "https://app.example/connect/google/B5_tok", expiresAt: expiresAt.toISOString() });
    expect(sendEmail).not.toHaveBeenCalled();
    expect(sendEmailViaGmail).not.toHaveBeenCalled();
    expect(emailReplyQueue.add).not.toHaveBeenCalled();
  });

  it("passes the lib's refusal through", async () => {
    (createClientSignInLink as jest.Mock).mockResolvedValue({ ok: false, error: "The client's own login is already connected." });
    expect(await sendClientSignInLink("B5_client_a", "GOOGLE_GA")).toEqual({
      ok: false,
      error: "The client's own login is already connected.",
    });
  });
});

describe("grey Ads link", () => {
  beforeEach(() => {
    signInAs("ADMIN");
    (checkClientLogin as jest.Mock).mockResolvedValue({ ok: true, kind: "GREY" });
  });

  it.each([
    [{ ok: true, kind: "AGENCY" }],
    [{ ok: true, kind: "CLIENT" }],
    [{ ok: false, code: "broken" }],
    [{ ok: false, code: "feature_off" }],
  ])("refuses server-side when the client's Ads login is %j", async (check) => {
    (checkClientLogin as jest.Mock).mockResolvedValue(check);
    const r = await sendAdsLinkRequestAction("B5_client_a", "1112223333");
    expect(r.ok).toBe(false);
    expect(sendAdsLinkRequest).not.toHaveBeenCalled();
    expect(checkClientLogin).toHaveBeenCalledWith("B5_client_a", "GOOGLE_ADS");
  });

  it("sends when nothing is connected yet", async () => {
    (checkClientLogin as jest.Mock).mockResolvedValue({ ok: false, code: "not_connected" });
    (sendAdsLinkRequest as jest.Mock).mockResolvedValue({ status: "PENDING", resourceName: "x" });
    expect(await sendAdsLinkRequestAction("B5_client_a", "1112223333")).toEqual({ ok: true, status: "PENDING" });
  });

  it("returns the status and mirrors the id into the legacy column", async () => {
    (sendAdsLinkRequest as jest.Mock).mockResolvedValue({ status: "PENDING", resourceName: "x" });
    db.clientDataSourceId.findMany.mockResolvedValue([{ externalId: "1112223333" }]);
    const r = await sendAdsLinkRequestAction("B5_client_a", "111-222-3333");
    expect(sendAdsLinkRequest).toHaveBeenCalledWith("B5_client_a", "111-222-3333");
    expect(r).toEqual({ ok: true, status: "PENDING" });
    expect(db.clientAccount.update).toHaveBeenCalledWith({
      where: { id: "B5_client_a" },
      data: { lsaCustomerId: "1112223333" },
    });
  });

  it("explains safe mode instead of throwing", async () => {
    (sendAdsLinkRequest as jest.Mock).mockRejectedValue(new OutboundBlockedError("ads", "1112223333", "off"));
    const r = await sendAdsLinkRequestAction("B5_client_a", "1112223333");
    expect(r).toEqual({ ok: false, error: expect.stringMatching(/safe mode/i) });
  });
});

describe("getDataSources", () => {
  beforeEach(() => signInAs("MANAGER"));

  it("shows the login in use, the error label, the pin and the chosen ids per service", async () => {
    (checkClientLogin as jest.Mock).mockImplementation(async (_c: string, service: string) =>
      service === "GOOGLE_GBP"
        ? { ok: true, kind: "GREY" }
        : service === "GOOGLE_ADS"
          ? { ok: false, code: "feature_off" }
          : service === "GOOGLE_GA"
            ? { ok: false, code: "broken" }
            : { ok: false, code: "not_connected" },
    );
    db.clientDataSource.findMany.mockResolvedValue([
      {
        service: "GOOGLE_GBP",
        pinned: "GREY",
        ids: [
          { externalId: "555", label: "B5 Shop", active: true },
          { externalId: "556", label: null, active: false },
        ],
      },
    ]);
    const r = await getDataSources("B5_client_a");
    if (!r.ok) throw new Error("expected ok");
    const by = Object.fromEntries(r.services.map((s) => [s.service, s]));
    expect(by.GOOGLE_GBP).toMatchObject({ login: { ok: true, kind: "GREY" }, pinned: "GREY", ids: [{ id: "555", label: "B5 Shop" }] });
    expect(by.GOOGLE_ADS.login).toEqual({ ok: false, code: "feature_off", label: "Feature off" });
    expect(by.GOOGLE_GA.login).toEqual({ ok: false, code: "broken", label: "Reconnect needed" });
    expect(by.GOOGLE_GSC.login).toEqual({ ok: false, code: "not_connected", label: "Not connected" });
    expect(by.GOOGLE_GSC.ids).toEqual([]);
    // A removed id that wasn't released is listed apart, so the card can release it.
    expect(by.GOOGLE_GBP.removed).toEqual([{ id: "556", label: "556" }]);
    expect(db.clientDataSource.findMany.mock.calls[0][0].select.ids.where).toEqual({
      OR: [{ active: true }, { releasedAt: null }],
    });
  });

  it("lists the client's agency's reporting logins for GA and Search Console only, and the tied one", async () => {
    process.env.PLATFORM_GOOGLE_CLIENT_ID = "plat-id";
    process.env.PLATFORM_GOOGLE_CLIENT_SECRET = "plat-secret";
    (checkClientLogin as jest.Mock).mockResolvedValue({ ok: true, kind: "AGENCY" });
    db.agencyGoogleLogin.findMany.mockResolvedValue([
      { id: "agl_a1", accountEmail: "one@agency.test", status: "CONNECTED", oauthClientId: "plat-id" },
      { id: "agl_a2", accountEmail: "two@agency.test", status: "BROKEN", oauthClientId: "plat-id" },
    ]);
    db.clientDataSource.findMany.mockResolvedValue([
      { service: "GOOGLE_GSC", pinned: null, agencyLoginId: "agl_a1", agencyLogin: { accountEmail: "one@agency.test" }, ids: [] },
    ]);
    const r = await getDataSources("B5_client_a");
    if (!r.ok) throw new Error("expected ok");
    const by = Object.fromEntries(r.services.map((s) => [s.service, s]));
    expect(db.agencyGoogleLogin.findMany.mock.calls[0][0].where).toEqual({ agencyId: "B5_agency_a" });
    const logins = [
      { id: "agl_a1", email: "one@agency.test", working: true },
      { id: "agl_a2", email: "two@agency.test", working: false },
    ];
    expect(by.GOOGLE_GA.agencyLogins).toEqual(logins);
    expect(by.GOOGLE_GSC.agencyLogins).toEqual(logins);
    expect(by.GOOGLE_GBP.agencyLogins).toEqual([]);
    expect(by.GOOGLE_ADS.agencyLogins).toEqual([]);
    expect(by.GOOGLE_GSC.reportingLogin).toEqual({ id: "agl_a1", email: "one@agency.test" });
    expect(by.GOOGLE_GA.reportingLogin).toBeNull();
  });
});

describe("labels", () => {
  beforeEach(() => signInAs("ADMIN"));

  it("doesn't store a label that only repeats the id", async () => {
    await setDataSourceIds("B5_client_a", "GOOGLE_GA", [{ id: "properties/987", label: "properties/987" }, { id: "988", label: "988" }]);
    expect(db.clientDataSourceId.updateMany).not.toHaveBeenCalled();
  });
});
