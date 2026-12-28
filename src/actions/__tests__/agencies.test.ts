jest.mock("next/cache", () => ({ revalidatePath: jest.fn() }));
jest.mock("@/lib/auth", () => ({ auth: jest.fn() }));
jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: {
    user: { findUnique: jest.fn() },
    callrailLead: { findMany: jest.fn(async () => []) },
    automation: { findMany: jest.fn(async () => []) },
    agencySignInLink: { findMany: jest.fn(async () => []) },
    agency: {
      findMany: jest.fn(),
      findUnique: jest.fn(),
      findFirst: jest.fn(async () => null),
      create: jest.fn(),
      update: jest.fn(),
      delete: jest.fn(),
    },
    agencyConnection: {
      findUnique: jest.fn(),
      findFirst: jest.fn(async () => null),
      findMany: jest.fn(),
      upsert: jest.fn(),
      deleteMany: jest.fn(),
    },
  },
}));
jest.mock("@/lib/agencies/connections", () => ({
  ...jest.requireActual("@/lib/agencies/connections"),
  saveConnection: jest.fn(),
  getConnectionSecrets: jest.fn(),
}));
jest.mock("@/lib/whatsapp/group-policy", () => ({ whatsappModeFor: jest.fn(async () => "READ_ONLY") }));
jest.mock("@/lib/platform/connections", () => {
  const getPlatformConnection = jest.fn(async () => null);
  return {
    ...jest.requireActual("@/lib/platform/connections"),
    getPlatformConnection,
    // hasWorkingGoogle runs the resolver's walk (B3 review), which reads the grey
    // grant's state; it follows getPlatformConnection here.
    platformConnectionState: jest.fn(async (service: string) =>
      service === "GOOGLE" && (await getPlatformConnection())
        ? { id: "pc_google", status: "CONNECTED", accountEmail: "info@team.marketing", secrets: {} }
        : null,
    ),
  };
});
jest.mock("@/lib/agency-agents/launch", () => ({ defaultFeaturesForNewAgency: jest.fn(async (b: string[]) => b) }));
jest.mock("@/lib/callrail/client", () => ({ listAccounts: jest.fn() }));
jest.mock("@/lib/map-grids/spend", () => ({ agencyMapGridSpend: jest.fn(async () => ({ usd: 0.29, scans: 1 })) }));
jest.mock("@/lib/whatsapp/provider/whapi", () => ({ checkWhapiToken: jest.fn() }));
jest.mock("@/lib/platform-health/after-fix", () => ({
  ...jest.requireActual("@/lib/platform-health/after-fix"),
  reconcileAfterFix: jest.fn(async () => {}),
}));

import { auth } from "@/lib/auth";
import prisma from "@/lib/prisma";
import { getConnectionSecrets, saveConnection } from "@/lib/agencies/connections";
import { whatsappModeFor } from "@/lib/whatsapp/group-policy";
import { DEFAULT_AGENCY_FEATURES, HOUSE_AGENCY_ID } from "@/lib/agencies/constants";
import { listAccounts } from "@/lib/callrail/client";
import { agencyMapGridSpend } from "@/lib/map-grids/spend";
import { checkWhapiToken } from "@/lib/whatsapp/provider/whapi";
import { reconcileAfterFix } from "@/lib/platform-health/after-fix";
import {
  createAgency,
  deleteAgency,
  disconnectAgencyService,
  getAgencyDetail,
  listAgencies,
  saveCallrailConnection,
  saveLsaPortalConnection,
  saveWhatsappConnection,
  setAgencyFeatures,
  setWhatsappMode,
  updateAgency,
} from "@/actions/agencies";

const db = prisma as unknown as Record<string, Record<string, jest.Mock>>;
const save = saveConnection as jest.Mock;

function as(role: string) {
  (auth as jest.Mock).mockResolvedValue({ user: { id: "u1" } });
  db.user.findUnique.mockResolvedValue({ role });
}

const ENV = { ...process.env };

beforeEach(() => {
  jest.clearAllMocks();
  process.env.AUTH_SECRET = "s";
  process.env.NEXT_PUBLIC_APP_URL = "https://app.example.com";
  as("ADMIN");
  db.agency.findUnique.mockResolvedValue({ id: "a1", kind: "WHITE_LABEL" });
});
afterAll(() => {
  process.env = ENV;
});

describe("permissions", () => {
  it("rejects a CLIENT creating an agency", async () => {
    as("CLIENT");
    await expect(createAgency({ name: "Kogan LLC", brandName: "Kogan LLC" })).rejects.toThrow("Forbidden");
    expect(db.agency.create).not.toHaveBeenCalled();
  });

  it("rejects a CLIENT saving a connection", async () => {
    as("CLIENT");
    await expect(saveCallrailConnection("a1", "key")).rejects.toThrow("Forbidden");
    expect(save).not.toHaveBeenCalled();
  });

  it("lets a MEMBER manage agencies", async () => {
    as("MEMBER");
    await setAgencyFeatures("a1", []);
    expect(db.agency.update).toHaveBeenCalled();
  });

  it("lets a MEMBER list agencies but not a CLIENT", async () => {
    as("MEMBER");
    db.agency.findMany.mockResolvedValue([
      { id: "a1", kind: "WHITE_LABEL", name: "K", brandName: "K", _count: { clients: 2 } },
    ]);
    expect((await listAgencies())[0].clientCount).toBe(2);
    as("CLIENT");
    await expect(listAgencies()).rejects.toThrow("Forbidden");
  });
});

describe("agency records", () => {
  it("creates agencies as WHITE_LABEL and never lets kind be set from input", async () => {
    db.agency.create.mockResolvedValue({ id: "a1" });
    await createAgency({ name: " Kogan LLC ", brandName: "Kogan", kind: "HOUSE" } as never);
    expect(db.agency.create.mock.calls[0][0].data).toEqual({
      name: "Kogan LLC",
      brandName: "Kogan",
      reportEmail: null,
      kind: "WHITE_LABEL",
      // New agencies start with the default feature set (cannot drift from the constant).
      features: DEFAULT_AGENCY_FEATURES,
    });
  });

  it("refuses a name that exists in another case (shared check)", async () => {
    db.agency.findFirst.mockResolvedValueOnce({ id: "x" });
    expect(await createAgency({ name: " kogan ", brandName: "K" })).toEqual({
      ok: false,
      error: "An agency with that name already exists",
    });
    expect(db.agency.create).not.toHaveBeenCalled();
  });

  it("requires a name", async () => {
    expect(await createAgency({ name: "  ", brandName: "x" })).toMatchObject({ ok: false });
  });

  it("reports a duplicate name plainly", async () => {
    db.agency.create.mockRejectedValue(Object.assign(new Error("x"), { code: "P2002" }));
    expect(await createAgency({ name: "Kogan", brandName: "K" })).toEqual({
      ok: false,
      error: "An agency with that name already exists",
    });
  });

  it("never updates kind", async () => {
    await updateAgency("a1", { brandName: "New", kind: "HOUSE" } as never);
    expect(db.agency.update.mock.calls[0][0].data).not.toHaveProperty("kind");
  });

  it("saves the client reply-to address (Task E1), trimmed and lower-cased; blank clears it", async () => {
    expect(await updateAgency("a1", { replyToEmail: "  Team@Bravo.test " })).toEqual({ ok: true });
    expect(db.agency.update.mock.calls[0][0].data).toEqual({ replyToEmail: "team@bravo.test" });
    expect(await updateAgency("a1", { replyToEmail: "  " })).toEqual({ ok: true });
    expect(db.agency.update.mock.calls[1][0].data).toEqual({ replyToEmail: null });
  });

  it("saving a reply-to re-checks the agency's client email problem at once (final review I3)", async () => {
    await updateAgency("a1", { replyToEmail: "team@bravo.test" });
    expect(reconcileAfterFix).toHaveBeenCalledWith(["sender:a1"]);
    (reconcileAfterFix as jest.Mock).mockClear();
    await updateAgency("a1", { brandName: "New" });
    expect(reconcileAfterFix).not.toHaveBeenCalled();
  });

  it("refuses a reply-to that isn't one plain address (it goes in a header)", async () => {
    for (const bad of ["nope", "a@b.test\r\nBcc: x@evil.test", "A <a@b.test>", "a@b.test, c@d.test"]) {
      expect(await updateAgency("a1", { replyToEmail: bad })).toMatchObject({ ok: false });
    }
    expect(db.agency.update).not.toHaveBeenCalled();
  });

  it("only the team sets the reply-to address", async () => {
    as("CLIENT");
    await expect(updateAgency("a1", { replyToEmail: "x@y.test" })).rejects.toThrow("Forbidden");
    expect(db.agency.update).not.toHaveBeenCalled();
  });

  it("refuses to delete the house agency", async () => {
    expect(await deleteAgency(HOUSE_AGENCY_ID)).toMatchObject({ ok: false });
    expect(db.agency.delete).not.toHaveBeenCalled();
  });

  it("refuses to delete an agency that still has clients", async () => {
    db.agency.findUnique.mockResolvedValue({ id: "a1", kind: "WHITE_LABEL", _count: { clients: 1 } });
    expect(await deleteAgency("a1")).toMatchObject({ ok: false });
    expect(db.agency.delete).not.toHaveBeenCalled();
  });
});

describe("features", () => {
  it("setAgencyFeatures rejects a CLIENT", async () => {
    as("CLIENT");
    await expect(setAgencyFeatures("a1", ["tool:lsa"])).rejects.toThrow("Forbidden");
    expect(db.agency.update).not.toHaveBeenCalled();
  });

  it("setAgencyFeatures on the house stores its features like any agency", async () => {
    db.agency.findUnique.mockResolvedValue({ id: HOUSE_AGENCY_ID, kind: "HOUSE", features: [] });
    expect(await setAgencyFeatures(HOUSE_AGENCY_ID, ["tool:gbp"])).toMatchObject({ ok: true });
    expect(db.agency.update.mock.calls[0][0].data.features).toEqual(["tool:gbp"]);
  });

  it("setAgencyFeatures drops unknown keys", async () => {
    db.automation.findMany.mockResolvedValue([{ key: "blog-social" }]);
    await setAgencyFeatures("a1", ["tool:lsa", "automation:blog-social", "tool:nope", "automation:nope"]);
    expect(db.agency.update.mock.calls[0][0].data.features).toEqual(["tool:lsa", "automation:blog-social"]);
  });

  it("setAgencyFeatures keeps tool:agents and drops the old per-agent keys", async () => {
    db.automation.findMany.mockResolvedValue([]);
    await setAgencyFeatures("a1", ["tool:agents", "agent:seo", "agent:content", "agent:ads"]);
    expect(db.agency.update.mock.calls[0][0].data.features).toEqual(["tool:agents"]);
  });

  it("setAgencyFeatures keeps stored automation keys the editor can't show (no Automation rows)", async () => {
    db.automation.findMany.mockResolvedValue([]);
    db.agency.findUnique.mockResolvedValue({
      id: "a1",
      kind: "WHITE_LABEL",
      features: ["tool:gbp", "automation:blog-social", "automation:photos"],
    });
    await setAgencyFeatures("a1", ["tool:gbp", "run:map-grids"]);
    expect(db.agency.update.mock.calls[0][0].data.features).toEqual([
      "tool:gbp",
      "run:map-grids",
      "automation:blog-social",
      "automation:photos",
    ]);
  });

  it("setAgencyFeatures removes a shown automation the team unticks", async () => {
    db.automation.findMany.mockResolvedValue([{ key: "blog-social" }]);
    db.agency.findUnique.mockResolvedValue({
      id: "a1",
      kind: "WHITE_LABEL",
      features: ["tool:gbp", "automation:blog-social", "automation:photos"],
    });
    await setAgencyFeatures("a1", ["tool:gbp"]);
    expect(db.agency.update.mock.calls[0][0].data.features).toEqual(["tool:gbp", "automation:photos"]);
  });

  it("setAgencyFeatures keeps known run keys and drops unknown ones", async () => {
    db.agency.findUnique.mockResolvedValue({ id: "agB", kind: "WHITE_LABEL", features: [] });
    await setAgencyFeatures("agB", ["tool:gbp", "run:gbp", "run:bogus"]);
    expect(db.agency.update.mock.calls[0][0].data.features).toEqual(["tool:gbp", "run:gbp"]);
  });

  it("setAgencyFeatures on the house keeps run keys from input", async () => {
    db.agency.findUnique.mockResolvedValue({ id: HOUSE_AGENCY_ID, kind: "HOUSE", features: [] });
    await setAgencyFeatures(HOUSE_AGENCY_ID, ["run:gbp", "run:bogus"]);
    expect(db.agency.update.mock.calls[0][0].data.features).toEqual(["run:gbp"]);
  });

  it("getAgencyDetail lists the automations to choose from", async () => {
    db.agency.findUnique.mockResolvedValue({ id: "a1", kind: "WHITE_LABEL", features: [] });
    db.agencyConnection.findMany.mockResolvedValue([]);
    db.automation.findMany.mockResolvedValue([{ key: "blog-social", name: "Blog" }]);
    expect((await getAgencyDetail("a1"))?.automations).toEqual([{ key: "blog-social", name: "Blog" }]);
  });

  it("getAgencyDetail carries this month's map grid spend for the team", async () => {
    db.agency.findUnique.mockResolvedValue({ id: "a1", kind: "WHITE_LABEL", features: [] });
    db.agencyConnection.findMany.mockResolvedValue([]);
    expect((await getAgencyDetail("a1"))?.mapGridSpend).toEqual({ usd: 0.29, scans: 1 });
    expect(agencyMapGridSpend).toHaveBeenCalledWith("a1");
  });
});

describe("connections", () => {
  it("never returns secrets from getAgencyDetail", async () => {
    db.agency.findUnique.mockResolvedValue({ id: "a1", kind: "WHITE_LABEL", name: "K", brandName: "K" });
    db.agencyConnection.findMany.mockResolvedValue([
      { id: "c1", service: "CALLRAIL", label: "L", status: "CONNECTED", lastError: null },
    ]);
    const detail = await getAgencyDetail("a1");
    expect(JSON.stringify(detail)).not.toContain("secretsEnc");
    expect(db.agencyConnection.findMany.mock.calls[0][0].select.secretsEnc).toBeUndefined();
  });

  describe("work on the platform grey account (onPlatform)", () => {
    const platConn = jest.requireMock("@/lib/platform/connections").getPlatformConnection as jest.Mock;
    beforeEach(() => {
      db.agency.findUnique.mockResolvedValue({ id: "a1", kind: "WHITE_LABEL", name: "K", brandName: "K", features: ["tool:gbp"] });
      db.agencyConnection.findUnique.mockResolvedValue(null);
    });

    it("is true with no own GBP row and the platform account connected", async () => {
      db.agencyConnection.findMany.mockResolvedValue([]);
      platConn.mockResolvedValue({ refreshToken: "rt", accountEmail: "info@team.marketing" });
      expect((await getAgencyDetail("a1"))?.onPlatform).toEqual(["GOOGLE_GBP", "GOOGLE_GMAIL", "GOOGLE_DRIVE"]);
    });

    it("is false when the platform account isn't connected", async () => {
      db.agencyConnection.findMany.mockResolvedValue([]);
      platConn.mockResolvedValue(null);
      expect((await getAgencyDetail("a1"))?.onPlatform).toEqual([]);
    });

    it("is false when the agency has its own GBP login, even a broken one", async () => {
      db.agencyConnection.findMany.mockResolvedValue([{ id: "g", service: "GOOGLE_GBP", status: "BROKEN" }]);
      db.agencyConnection.findUnique.mockResolvedValue({ status: "BROKEN" });
      platConn.mockResolvedValue({ refreshToken: "rt", accountEmail: "info@team.marketing" });
      expect((await getAgencyDetail("a1"))?.onPlatform).not.toContain("GOOGLE_GBP");
    });

    it("applies to the house agency like any agency (Magnet is a regular agency)", async () => {
      db.agency.findUnique.mockResolvedValue({ id: HOUSE_AGENCY_ID, kind: "HOUSE", name: "M", brandName: "M", features: [] });
      db.agencyConnection.findMany.mockResolvedValue([]);
      platConn.mockResolvedValue({ refreshToken: "rt", accountEmail: "info@team.marketing" });
      expect((await getAgencyDetail(HOUSE_AGENCY_ID))?.onPlatform).toContain("GOOGLE_GMAIL");
    });
  });

  it("shows call leads that failed or are waiting on a connection", async () => {
    db.agency.findUnique.mockResolvedValue({ id: "a1", kind: "WHITE_LABEL", name: "K", brandName: "K" });
    db.agencyConnection.findMany.mockResolvedValue([]);
    db.callrailLead.findMany.mockResolvedValue([{ id: "l1", status: "FAILED" }]);
    const detail = await getAgencyDetail("a1");
    expect(detail?.leadProblems).toHaveLength(1);
    expect(db.callrailLead.findMany.mock.calls[0][0].where.clientAccount).toEqual({ agencyId: "a1" });
  });

  it("gives webhook URLs for WhatsApp and CallRail", async () => {
    db.agency.findUnique.mockResolvedValue({ id: "a1", kind: "WHITE_LABEL", name: "K", brandName: "K" });
    db.agencyConnection.findMany.mockResolvedValue([
      { id: "c1", service: "CALLRAIL" },
      { id: "c2", service: "WHATSAPP" },
    ]);
    const detail = await getAgencyDetail("a1");
    expect(detail?.connections[0].webhookUrl).toMatch(
      /^https:\/\/app\.example\.com\/api\/integrations\/callrail\/webhooks\/c1\?t=[0-9a-f]{64}$/,
    );
    expect(detail?.connections[1].webhookUrl).toMatch(
      /^https:\/\/app\.example\.com\/api\/whatsapp\/webhook\/agency\/c2\?t=/,
    );
  });

  it("rejects a CallRail key that fails the live check and saves nothing", async () => {
    (listAccounts as jest.Mock).mockRejectedValue(new Error("401"));
    expect(await saveCallrailConnection("a1", "bad")).toMatchObject({ ok: false });
    expect(save).not.toHaveBeenCalled();
  });

  it("saves a working CallRail key with the account names as the label", async () => {
    (listAccounts as jest.Mock).mockResolvedValue([{ id: "A", name: "Kogan" }]);
    expect(await saveCallrailConnection("a1", " key ")).toEqual({ ok: true });
    expect(save).toHaveBeenCalledWith("a1", "CALLRAIL", { apiKey: "key" }, "Kogan");
  });

  it("rejects a Whapi token that fails the check", async () => {
    (checkWhapiToken as jest.Mock).mockResolvedValue({ ok: false, error: "401" });
    expect(await saveWhatsappConnection("a1", "bad-token-value-long-enough")).toMatchObject({ ok: false });
    expect(save).not.toHaveBeenCalled();
  });

  it("saves a working Whapi token with the phone as the label", async () => {
    (checkWhapiToken as jest.Mock).mockResolvedValue({ ok: true, phone: "15551234567" });
    await saveWhatsappConnection("a1", "good-token-value-long-enough");
    expect(save).toHaveBeenCalledWith(
      "a1",
      "WHATSAPP",
      { token: "good-token-value-long-enough", mode: "READ_ONLY" },
      "15551234567",
    );
  });

  it("replacing a token keeps the number's mode", async () => {
    (whatsappModeFor as jest.Mock).mockResolvedValueOnce("FULL");
    (checkWhapiToken as jest.Mock).mockResolvedValue({ ok: true, phone: "1" });
    await saveWhatsappConnection("a1", "good-token-value-long-enough");
    expect(save.mock.calls[0][2]).toEqual({ token: "good-token-value-long-enough", mode: "FULL" });
  });

  it("saves the house agency's (Magnet's) own connections like any agency's", async () => {
    db.agency.findUnique.mockResolvedValue({ id: HOUSE_AGENCY_ID, kind: "HOUSE" });
    (listAccounts as jest.Mock).mockResolvedValue([{ id: "A", name: "Magnet CallRail" }]);
    expect(await saveCallrailConnection(HOUSE_AGENCY_ID, "k")).toEqual({ ok: true });
    (checkWhapiToken as jest.Mock).mockResolvedValue({ ok: true, phone: "15550000000" });
    expect(await saveWhatsappConnection(HOUSE_AGENCY_ID, "magnet-token-long-enough")).toEqual({ ok: true });
    expect(save).toHaveBeenCalledWith(HOUSE_AGENCY_ID, "WHATSAPP", expect.objectContaining({ token: "magnet-token-long-enough" }), "15550000000");
  });

  it("refuses a connection for an agency that doesn't exist", async () => {
    db.agency.findUnique.mockResolvedValue(null);
    expect(await saveCallrailConnection("nope", "k")).toMatchObject({ ok: false });
    expect(save).not.toHaveBeenCalled();
  });

  describe("WhatsApp mode", () => {
    beforeEach(() => {
      db.agencyConnection.findUnique.mockResolvedValue({ label: "15550000000" });
      (getConnectionSecrets as jest.Mock).mockResolvedValue({ token: "tok", mode: "READ_ONLY" });
    });

    it("an admin can make Magnet's number FULL; the token is kept", async () => {
      expect(await setWhatsappMode(HOUSE_AGENCY_ID, "FULL")).toEqual({ ok: true });
      expect(save).toHaveBeenCalledWith(HOUSE_AGENCY_ID, "WHATSAPP", { token: "tok", mode: "FULL" }, "15550000000");
    });

    it("only a platform admin can change it", async () => {
      as("MANAGER");
      expect(await setWhatsappMode("a1", "FULL")).toMatchObject({ ok: false });
      expect(save).not.toHaveBeenCalled();
    });

    it("refuses an unknown mode and a missing number", async () => {
      expect(await setWhatsappMode("a1", "LOUD" as never)).toMatchObject({ ok: false });
      db.agencyConnection.findUnique.mockResolvedValue(null);
      expect(await setWhatsappMode("a1", "FULL")).toMatchObject({ ok: false });
      expect(save).not.toHaveBeenCalled();
    });
  });

  describe("sign-in links", () => {
    it("are refused for Gmail and Drive (the link page only opens GBP and Ads)", async () => {
      const { createAgencySignInLink } = await import("@/actions/agencies");
      expect(await createAgencySignInLink("a1", "GOOGLE_GMAIL")).toMatchObject({ ok: false });
      expect(await createAgencySignInLink("a1", "GOOGLE_DRIVE")).toMatchObject({ ok: false });
    });
  });

  describe("LSA portal session", () => {
    it("saves Magnet's session name", async () => {
      expect(await saveLsaPortalConnection(HOUSE_AGENCY_ID, " magnet-bot ")).toEqual({ ok: true });
      expect(save).toHaveBeenCalledWith(HOUSE_AGENCY_ID, "LSA_PORTAL", { session: "magnet-bot" }, "Session magnet-bot");
    });

    it("refuses a session name another agency already uses", async () => {
      db.agencyConnection.findFirst.mockResolvedValueOnce({ id: "other" });
      expect(await saveLsaPortalConnection("a1", "magnet-bot")).toMatchObject({ ok: false, error: expect.stringMatching(/another agency/i) });
      expect(save).not.toHaveBeenCalled();
      const where = db.agencyConnection.findFirst.mock.calls[0][0].where;
      expect(where).toMatchObject({ service: "LSA_PORTAL", agencyId: { not: "a1" } });
    });

    it("refuses a name with odd characters", async () => {
      expect(await saveLsaPortalConnection("a1", "bad name; rm")).toMatchObject({ ok: false });
      expect(save).not.toHaveBeenCalled();
    });
  });

  it("disconnect deletes only that service", async () => {
    await disconnectAgencyService("a1", "CALLRAIL");
    expect(db.agencyConnection.deleteMany).toHaveBeenCalledWith({
      where: { agencyId: "a1", service: "CALLRAIL" },
    });
  });
});
