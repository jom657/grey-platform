/**
 * @jest-environment node
 *
 * Final review findings: the login choice, feature limits and lost follow-ups.
 */
jest.mock("next/cache", () => ({ revalidatePath: jest.fn() }));
jest.mock("@/lib/auth", () => ({ auth: jest.fn() }));
jest.mock("@/lib/agents/auth", () => ({ requireAdminOrManager: jest.fn(async () => ({ userId: "u", role: "ADMIN" })) }));
jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: {
    agency: { findUnique: jest.fn() },
    // The agency's own login exists (grey-account fallback: platform/google-resolver.test).
    agencyConnection: { findUnique: jest.fn(async () => ({ status: "CONNECTED", oauthClientId: "i" })) },
    automation: { findUnique: jest.fn() },
    automationClient: { upsert: jest.fn(), findMany: jest.fn(async () => []) },
    clientAccount: { findMany: jest.fn(async () => []), findUnique: jest.fn() },
    // B3: ids live in ClientDataSourceId; logins come from the per-client resolver.
    clientDataSourceId: { findUnique: jest.fn(async () => null), findMany: jest.fn(async () => []) },
    clientConnection: { findUnique: jest.fn(async () => null), findMany: jest.fn(async () => []) },
    platformConnection: { findUnique: jest.fn(async () => null) },
    gbpAutomationConfig: { findMany: jest.fn(async () => []) },
    gbpReviewRecord: { findMany: jest.fn(async () => []), updateMany: jest.fn() },
    lsaAutomationConfig: { findUnique: jest.fn(), update: jest.fn(), upsert: jest.fn(), findMany: jest.fn(async () => []) },
    lsaLead: { findMany: jest.fn(), update: jest.fn(), updateMany: jest.fn() },
    skillRun: { findFirst: jest.fn(async () => null) },
  },
}));
jest.mock("@/lib/agencies/connections", () => {
  class AgencyConnectionError extends Error {}
  return {
    AgencyConnectionError,
    getConnectionSecrets: jest.fn(async () => ({ refreshToken: "rt", managerCustomerId: "999" })),
    markConnectionBroken: jest.fn(async () => true),
  };
});
jest.mock("@/lib/notifications/discord", () => ({ notifyDiscord: jest.fn() }));
jest.mock("@/lib/magnet/db", () => ({ isMagnetConfigured: jest.fn(() => false), magnetQuery: jest.fn(async () => []) }));
jest.mock("@/lib/lsa/reply-drafter", () => ({ draftLeadReply: jest.fn(async () => "hello") }));
jest.mock("@/lib/lsa/notify", () => ({ notifyLeadEvent: jest.fn() }));
jest.mock("@/lib/gbp/oauth", () => ({
  isGbpConfigured: async () => true,
  isGbpSetUp: () => true,
}));
jest.mock("@/lib/lsa/oauth", () => ({
  adsDeveloperToken: () => "dev",
  isLsaConfigured: () => true,
  missingLsaAdsEnvVars: () => [],
}));

import { AgencyConnectionError } from "@/lib/agencies/connections";
import {
  clearAgencyGoogleCache,
  getAgencyGoogleToken,
  locationUsableByClient,
} from "@/lib/agencies/google";
import { ClientLoginError } from "@/lib/platform/client-login";
import { ownerOfExternalId } from "@/lib/platform/data-source-ids";
import { setPhotoEnrollment } from "@/actions/photos";
import { toggleLsaAutomation } from "@/actions/lsa-automation";
import { replyToReview } from "@/lib/gbp/api";
import { tickGbpAutoDraft, tickGbpAutoPost, tickGbpMonitor } from "@/lib/gbp/scheduler";
import { featureClientWhere } from "@/lib/agencies/features";
import { searchLeads } from "@/lib/lsa/ads-api";
import { lsaDigits } from "@/lib/lsa/clients";
import { tickLsaFollowups } from "@/lib/lsa/scheduler";
import { listActiveLsaCustomerIds } from "@/lib/lsa/sync";
import prisma from "@/lib/prisma";

const db = prisma as unknown as Record<string, Record<string, jest.Mock>>;
const fetchMock = jest.fn();
const ENV = { ...process.env };

type Client = {
  id?: string;
  agencyId: string;
  magnetClientId?: number;
  businessName?: string;
  status?: string;
  lsaCustomerId: string | null;
  gbpLocationIds: string | null;
  agency?: { features: string[]; connections: unknown[] };
};

/** White-label clients with their ids in ClientDataSourceId (normalized like the backfill). */
function whiteLabelClients(rows: Client[]) {
  const list = rows.map((r) => ({ ...r, id: r.id ?? "c1" }));
  const ids: { service: string; externalId: string; clientAccountId: string; agencyId: string }[] = [];
  for (const c of list) {
    for (const raw of (c.lsaCustomerId ?? "").split(",").filter(Boolean))
      ids.push({ service: "GOOGLE_ADS", externalId: raw.replace(/\D/g, ""), clientAccountId: c.id, agencyId: c.agencyId });
    for (const raw of (c.gbpLocationIds ?? "").split(",").filter(Boolean))
      ids.push({ service: "GOOGLE_GBP", externalId: raw.trim(), clientAccountId: c.id, agencyId: c.agencyId });
  }
  const shape = (r: (typeof ids)[number]) => ({
    active: true,
    externalId: r.externalId,
    dataSource: { clientAccountId: r.clientAccountId, clientAccount: { agencyId: r.agencyId } },
  });
  db.clientDataSourceId.findUnique.mockImplementation(
    async ({ where }: { where: { service_externalId: { service: string; externalId: string } } }) => {
      const k = where.service_externalId;
      const r = ids.find((i) => i.service === k.service && i.externalId === k.externalId);
      return r ? shape(r) : null;
    },
  );
  db.clientDataSourceId.findMany.mockImplementation(
    async ({ where }: { where: { service: string; dataSource?: { clientAccountId?: string } } }) =>
      ids
        .filter((i) => i.service === where.service)
        .filter((i) => !where.dataSource?.clientAccountId || where.dataSource.clientAccountId === i.clientAccountId)
        .map(shape),
  );
  const features = (c: Client) => c.agency?.features ?? ["tool:gbp", "tool:lsa"];
  db.clientAccount.findMany.mockImplementation(async ({ where }: { where?: { id?: { in: string[] } } }) =>
    list
      .filter((c) => !where?.id || where.id.in.includes(c.id))
      .map((c) => ({
        id: c.id,
        magnetClientId: c.magnetClientId ?? null,
        businessName: c.businessName ?? "x",
        status: c.status ?? "ACTIVE",
        agencyId: c.agencyId,
        agency: { kind: "WHITE_LABEL", features: features(c) },
        dataSources: [],
      })),
  );
  db.clientAccount.findUnique.mockImplementation(async ({ where }: { where: { id: string } }) => {
    const c = list.find((x) => x.id === where.id);
    return c ? { agencyId: c.agencyId, agency: { kind: "WHITE_LABEL", features: features(c) }, dataSources: [] } : null;
  });
  // An agency listed with no connections has no own login.
  db.agencyConnection.findUnique.mockImplementation(
    async ({ where }: { where: { agencyId_service: { agencyId: string } } }) => {
      const c = list.find((x) => x.agencyId === where.agencyId_service.agencyId);
      return c?.agency && c.agency.connections.length === 0 ? null : { id: "conn", status: "CONNECTED", oauthClientId: "i" };
    },
  );
}

function respond(status: number, body: unknown = {}) {
  fetchMock.mockResolvedValueOnce({
    ok: status < 400,
    status,
    json: async () => body,
    text: async () => JSON.stringify(body),
  });
}

beforeEach(() => {
  jest.clearAllMocks();
  fetchMock.mockReset();
  clearAgencyGoogleCache();
  global.fetch = fetchMock as unknown as typeof fetch;
  process.env.PLATFORM_GOOGLE_CLIENT_ID = "i";
  process.env.PLATFORM_GOOGLE_CLIENT_SECRET = "s";
  process.env.PLATFORM_GOOGLE_ADS_DEVELOPER_TOKEN = "dev";
  db.agency.findUnique.mockResolvedValue({ kind: "WHITE_LABEL", features: ["tool:gbp", "tool:lsa"] });
  db.clientAccount.findMany.mockResolvedValue([]);
});
afterAll(() => {
  process.env = ENV;
});

describe("the id lookup (ClientDataSourceId)", () => {
  it("sees an id added a moment ago, instead of using a login from a stale cache", async () => {
    whiteLabelClients([]);
    expect(await ownerOfExternalId("GOOGLE_ADS", "111")).toBeNull();
    whiteLabelClients([{ agencyId: "a1", lsaCustomerId: "111", gbpLocationIds: "9" }]);
    expect(await ownerOfExternalId("GOOGLE_ADS", "111")).toEqual({ clientAccountId: "c1", agencyId: "a1" });
    expect(await ownerOfExternalId("GOOGLE_GBP", "accounts/1/locations/9")).toEqual({ clientAccountId: "c1", agencyId: "a1" });
  });

  it("locationUsableByClient refuses a stored row whose id left the client", async () => {
    whiteLabelClients([]);
    expect(await locationUsableByClient("c1", "accounts/1/locations/9")).toBe(false);
    whiteLabelClients([{ agencyId: "a1", lsaCustomerId: null, gbpLocationIds: "9" }]);
    expect(await locationUsableByClient("c1", "accounts/1/locations/9")).toBe(true);
  });

  it("locationUsableByClient: a Magnet client's location must be one of its own ids too (no house fallback)", async () => {
    whiteLabelClients([]);
    expect(await locationUsableByClient("c_magnet", "accounts/1/locations/9")).toBe(false);
    whiteLabelClients([{ id: "c_magnet", agencyId: "agency_magnet", lsaCustomerId: null, gbpLocationIds: "9" }]);
    expect(await locationUsableByClient("c_magnet", "accounts/1/locations/9")).toBe(true);
    expect(await locationUsableByClient("c_other", "accounts/1/locations/9")).toBe(false);
  });
});

describe("features at the login", () => {
  it("no token for GBP while tool:gbp is off, so every GBP call stops", async () => {
    db.agency.findUnique.mockResolvedValue({ kind: "WHITE_LABEL", features: ["tool:lsa"] });
    await expect(getAgencyGoogleToken("a1", "GOOGLE_GBP")).rejects.toBeInstanceOf(AgencyConnectionError);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("no token for LSA while tool:lsa is off", async () => {
    db.agency.findUnique.mockResolvedValue({ kind: "WHITE_LABEL", features: ["tool:gbp"] });
    await expect(getAgencyGoogleToken("a1", "GOOGLE_ADS")).rejects.toBeInstanceOf(AgencyConnectionError);
  });
});

describe("GBP ticks", () => {
  const where = () => featureClientWhere("tool:gbp");

  it("all three only load clients whose agency has GBP", async () => {
    await tickGbpMonitor();
    await tickGbpAutoDraft();
    await tickGbpAutoPost();
    const calls = db.gbpAutomationConfig.findMany.mock.calls;
    expect(calls).toHaveLength(3);
    for (const [arg] of calls) expect(arg.where.clientAccount).toEqual(where());
  });

  it("auto-post skips a stored review whose location left the white-label client", async () => {
    db.gbpAutomationConfig.findMany.mockResolvedValue([
      { id: "g", clientAccountId: "c1", replyMode: "AUTO_POST", autoPostMinStars: 1, negativeThreshold: 0 },
    ]);
    db.gbpReviewRecord.findMany.mockResolvedValue([
      { reviewId: "r", locationName: "accounts/1/locations/9", starRating: 5, draftText: "x" },
    ]);
    db.clientAccount.findUnique.mockResolvedValue({ agencyId: "a1", agency: { kind: "WHITE_LABEL" } });
    await tickGbpAutoPost();
    expect(db.gbpReviewRecord.updateMany).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("a dead cached token", () => {
  beforeEach(() => {
    whiteLabelClients([{ agencyId: "a1", lsaCustomerId: "111", gbpLocationIds: "9" }]);
  });

  it("GBP: a 401 drops the token and refreshes once, and a revoked grant marks it broken", async () => {
    respond(200, { access_token: "old", expires_in: 3600 }); // first token
    respond(401); // Google rejects it
    fetchMock.mockResolvedValueOnce({ ok: false, status: 400, text: async () => '{"error":"invalid_grant"}' });
    const err = await replyToReview("accounts/1/locations/9", "r", "x").catch((e) => e);
    expect(err).toBeInstanceOf(ClientLoginError);
    expect(err.code).toBe("broken");
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it("GBP: a 401 retried with a fresh token succeeds", async () => {
    respond(200, { access_token: "old", expires_in: 3600 });
    respond(401);
    respond(200, { access_token: "new", expires_in: 3600 });
    respond(200, {});
    await replyToReview("accounts/1/locations/9", "r", "x");
    expect(fetchMock.mock.calls[3][1].headers.Authorization).toBe("Bearer new");
  });

  it("LSA: a 401 retried with a fresh token succeeds", async () => {
    respond(200, { access_token: "old", expires_in: 3600 });
    respond(401);
    respond(200, { access_token: "new", expires_in: 3600 });
    respond(200, { results: [] });
    await searchLeads("111");
    expect(fetchMock.mock.calls[3][1].headers.Authorization).toBe("Bearer new");
  });
});

describe("follow-ups", () => {
  const LEAD = {
    id: "l1",
    lsaCustomerId: "111",
    googleLeadId: "g",
    followupIndex: 0,
    nextFollowupAt: new Date("2026-11-01T00:00:00Z"),
    contactName: null,
  };

  it("a lost login puts the lead back, so it sends after reconnecting", async () => {
    whiteLabelClients([
      {
        id: "c1",
        agencyId: "a1",
        magnetClientId: 1,
        businessName: "x",
        status: "ACTIVE",
        lsaCustomerId: "111",
        gbpLocationIds: null,
        agency: { features: ["tool:lsa"], connections: [{ id: "x" }] },
      },
    ]);
    db.lsaLead.findMany.mockResolvedValue([LEAD]);
    db.lsaAutomationConfig.findUnique.mockResolvedValue({
      enabled: true,
      followups: [{ delayMinutes: 1, template: "hi" }],
    });
    db.lsaLead.updateMany.mockResolvedValue({ count: 1 });
    fetchMock.mockResolvedValue({ ok: false, status: 400, text: async () => '{"error":"invalid_grant"}' });
    await tickLsaFollowups();
    expect(db.lsaLead.update).toHaveBeenCalledWith({
      where: { id: "l1" },
      data: { followupIndex: 0, nextFollowupAt: LEAD.nextFollowupAt, sequenceComplete: false },
    });
  });

  it("a mismatched id format is still recognized as white label and skipped when not ready", async () => {
    whiteLabelClients([
      {
        id: "c1",
        agencyId: "a1",
        magnetClientId: 1,
        businessName: "x",
        status: "ACTIVE",
        lsaCustomerId: "439-351-0294",
        gbpLocationIds: null,
        agency: { features: [], connections: [] },
      },
    ]);
    db.lsaLead.findMany.mockResolvedValue([{ ...LEAD, lsaCustomerId: "4393510294" }]);
    await tickLsaFollowups();
    expect(db.lsaAutomationConfig.findUnique).not.toHaveBeenCalled();
  });
});

describe("LSA ids in different formats", () => {
  it("lsaDigits strips everything but digits", () => {
    expect(lsaDigits("439-351 0294")).toBe("4393510294");
  });

  it("active ids drop a white-label id even if analytics wrote it differently", async () => {
    const magnet = jest.requireMock("@/lib/magnet/db");
    magnet.isMagnetConfigured.mockReturnValue(true);
    magnet.magnetQuery.mockResolvedValue([{ lsa_customer_id: "4393510294", inactive: false }]);
    whiteLabelClients([
      {
        id: "c1",
        agencyId: "a1",
        magnetClientId: 1,
        businessName: "x",
        status: "ACTIVE",
        lsaCustomerId: "439-351-0294",
        gbpLocationIds: null,
        agency: { features: [], connections: [] },
      },
    ]);
    expect([...(await listActiveLsaCustomerIds())]).toEqual([]);
    magnet.isMagnetConfigured.mockReturnValue(false);
  });
});

describe("turning LSA on", () => {
  it("refuses for an agency without the tool", async () => {
    whiteLabelClients([
      {
        id: "c1",
        agencyId: "a1",
        magnetClientId: 1,
        businessName: "x",
        status: "ACTIVE",
        lsaCustomerId: "111",
        gbpLocationIds: null,
        agency: { features: [], connections: [] },
      },
    ]);
    db.lsaAutomationConfig.findUnique.mockResolvedValue({ lsaCustomerId: "111" });
    expect(await toggleLsaAutomation("111", true)).toMatchObject({ error: expect.any(String) });
    expect(db.lsaAutomationConfig.update).not.toHaveBeenCalled();
  });

  it("turning it off always works", async () => {
    db.lsaAutomationConfig.findUnique.mockResolvedValue({ lsaCustomerId: "111" });
    expect(await toggleLsaAutomation("111", false)).toEqual({ ok: true });
  });
});

describe("Photos", () => {
  it("setPhotoEnrollment refuses without the automation", async () => {
    db.automation.findUnique.mockResolvedValue({ id: "auto1" });
    db.clientAccount.findUnique.mockResolvedValue({ agency: { kind: "WHITE_LABEL", features: ["tool:photos"] } });
    expect(await setPhotoEnrollment("c1", true)).toMatchObject({ ok: false });
    expect(db.automationClient.upsert).not.toHaveBeenCalled();
  });
});
