/**
 * @jest-environment node
 */
import { renderToStaticMarkup } from "react-dom/server";
import { createElement } from "react";

const agencyUpdate = jest.fn();
const agencyUpdateMany = jest.fn();
const agencyFindUnique = jest.fn();
const userFindUnique = jest.fn();
jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: { agency: { update: agencyUpdate, updateMany: agencyUpdateMany, findUnique: agencyFindUnique }, user: { findUnique: userFindUnique } },
}));
const portalAuth = jest.fn();
const teamAuth = jest.fn();
jest.mock("@/lib/auth", () => ({ portalAuth, auth: teamAuth }));
jest.mock("next/cache", () => ({ revalidatePath: jest.fn() }));
const reconcileAfterFix = jest.fn();
jest.mock("@/lib/platform-health/after-fix", () => ({ reconcileAfterFix, agencyFixSelectors: jest.fn() }));
jest.mock("@/lib/intake/links", () => ({ rotateIntakeLink: jest.fn(async () => ({ url: "https://x/start/tok" })) }));
// The team actions' other imports are not under test.
jest.mock("next/headers", () => ({ cookies: jest.fn() }));
jest.mock("@/lib/agencies/open-agency", () => ({ agencyScopeCookieOptions: {} }));
jest.mock("@/lib/agencies/connections", () => ({}));
jest.mock("@/lib/whatsapp/group-policy", () => ({ whatsappModeFor: jest.fn() }));
jest.mock("@/lib/agencies/google", () => ({ clearAgencyGoogleCache: jest.fn() }));
jest.mock("@/lib/clients/sync-magnet", () => ({ pullAgencyGbpIds: jest.fn(), pushAgencyGbpIds: jest.fn() }));
jest.mock("@/lib/callrail/client", () => ({ listAccounts: jest.fn() }));
jest.mock("@/lib/agencies/drive-folders", () => ({ queueAgencyDriveFolder: jest.fn() }));
jest.mock("@/lib/map-grids/spend", () => ({ agencyMapGridSpend: jest.fn() }));
jest.mock("@/lib/agencies/google-oauth", () => ({ googleClientFor: jest.fn(), googleReconnectNeeded: jest.fn(), isAgencyGoogleService: jest.fn() }));
jest.mock("@/lib/agencies/sign-in-links", () => ({}));
jest.mock("@/lib/whatsapp/provider/whapi", () => ({ checkWhapiToken: jest.fn() }));
jest.mock("@/lib/agency-workspace/team-access", () => ({ teamMayConnectReportingLogin: jest.fn() }));
jest.mock("@/lib/platform/google", () => ({ platformGoogleClient: jest.fn() }));
jest.mock("@/actions/agencies", () => ({ setAgencyFeatures: jest.fn() }));

import * as brandWrites from "@/lib/agencies/settings-writes";
import {
  rotatePortalIntakeLink,
  updatePortalAgencyPlaybook,
  updatePortalAgencySettings,
} from "../portal-agency-settings";
import { TEAM_READ_ONLY } from "@/lib/portal/write-guard";
import { PLAYBOOK_CHANGED } from "@/lib/agencies/playbook";
import { settingsTabHref } from "@/lib/portal/settings-tabs";

const staffB = { userId: "uB", agencyId: "agB", agencyRole: "OWNER", viewer: "agency", canWrite: true };
const member = { userId: "m1", agencyId: "agB", teamRole: "MEMBER", viewer: "team", canWrite: false };

beforeEach(() => {
  jest.clearAllMocks();
  portalAuth.mockResolvedValue(staffB);
  agencyUpdate.mockResolvedValue({});
  agencyUpdateMany.mockResolvedValue({ count: 1 });
  agencyFindUnique.mockResolvedValue({ agentPlaybook: null, updatedAt: new Date("2026-12-01T00:00:00Z") });
  userFindUnique.mockResolvedValue({ name: "Bea", email: "b@x.com" });
});

describe("updatePortalAgencySettings", () => {
  it("updates the session agency's brand fields only; name and agencyId in the input are ignored", async () => {
    const r = await updatePortalAgencySettings({ brandName: "New", name: "Hacked", agencyId: "agA" });
    expect(r).toEqual({ ok: true });
    expect(agencyUpdate).toHaveBeenCalledTimes(1);
    expect(agencyUpdate).toHaveBeenCalledWith({ where: { id: "agB" }, data: { brandName: "New" } });
  });

  it("stores a valid logo link and refuses a non-http(s) one", async () => {
    await expect(updatePortalAgencySettings({ logoUrl: "javascript:alert(1)" })).resolves.toMatchObject({ ok: false });
    await expect(updatePortalAgencySettings({ logoUrl: "ftp://x/y.png" })).resolves.toMatchObject({ ok: false });
    expect(agencyUpdate).not.toHaveBeenCalled();
    await expect(updatePortalAgencySettings({ logoUrl: "https://x.com/l.png" })).resolves.toEqual({ ok: true });
    expect(agencyUpdate).toHaveBeenCalledWith({ where: { id: "agB" }, data: { logoUrl: "https://x.com/l.png" } });
    await updatePortalAgencySettings({ logoUrl: "" });
    expect(agencyUpdate).toHaveBeenLastCalledWith({ where: { id: "agB" }, data: { logoUrl: null } });
  });

  it("a team MEMBER is refused and nothing is written", async () => {
    portalAuth.mockResolvedValue(member);
    await expect(updatePortalAgencySettings({ brandName: "x" })).resolves.toEqual({ ok: false, error: TEAM_READ_ONLY });
    expect(agencyUpdate).not.toHaveBeenCalled();
  });

  it("a bad reply-to is refused; a good one re-checks the sender Health row for this agency", async () => {
    await expect(updatePortalAgencySettings({ replyToEmail: "nope" })).resolves.toEqual({
      ok: false,
      error: "Enter a valid reply-to email address",
    });
    expect(agencyUpdate).not.toHaveBeenCalled();
    await updatePortalAgencySettings({ replyToEmail: "Hi@Agency.com" });
    expect(agencyUpdate).toHaveBeenCalledWith({ where: { id: "agB" }, data: { replyToEmail: "hi@agency.com" } });
    expect(reconcileAfterFix).toHaveBeenCalledWith(["sender:agB"]);
  });

  it("the team updateAgency and the portal action both go through updateAgencyBrandFields", async () => {
    // Same module object the actions import: spy on its export.
    const spy = jest.spyOn(brandWrites, "updateAgencyBrandFields");
    const { updateAgency } = jest.requireActual<typeof import("../agencies")>("../agencies");
    teamAuth.mockResolvedValue({ user: { id: "t1" } });
    const prisma = jest.requireMock("@/lib/prisma").default;
    prisma.user.findUnique.mockResolvedValue({ role: "MANAGER" });
    await updateAgency("agA", { name: "Internal", replyToEmail: "a@b.co" });
    await updatePortalAgencySettings({ replyToEmail: "a@b.co" });
    expect(spy).toHaveBeenCalledTimes(2);
    expect(spy.mock.calls[0]).toEqual(["agA", { replyToEmail: "a@b.co" }, { name: "Internal" }]);
    expect(spy.mock.calls[1][0]).toBe("agB");
    spy.mockRestore();
  });
});

describe("the other portal settings actions", () => {
  it("the playbook saves for the session agency with the user as actor; a MEMBER is refused", async () => {
    const r = await updatePortalAgencyPlaybook({ about: "family run", voice: "warm", rules: "", deliverableFormat: "", neverDo: "" }, null);
    expect(r.ok).toBe(true);
    expect(agencyUpdateMany.mock.calls[0][0].where).toMatchObject({ id: "agB" });
    expect(agencyUpdateMany.mock.calls[0][0].data.agentPlaybook.updatedBy).toBe("Bea");
    expect(agencyUpdateMany.mock.calls[0][0].data.agentPlaybook.about).toBe("family run");
    portalAuth.mockResolvedValue(member);
    await expect(updatePortalAgencyPlaybook({}, null)).resolves.toEqual({ ok: false, error: TEAM_READ_ONLY });
    agencyUpdateMany.mockClear();
    expect(agencyUpdateMany).not.toHaveBeenCalled();
  });

  it("a stale playbook save returns the changed-while-open text and writes nothing", async () => {
    agencyFindUnique.mockResolvedValue({ agentPlaybook: { about: "Agent", updatedAt: "2026-12-10T00:00:00.000Z" }, updatedAt: new Date() });
    const r = await updatePortalAgencyPlaybook({ about: "Mine" }, "2026-12-01T00:00:00.000Z");
    expect(r).toEqual({ ok: false, error: PLAYBOOK_CHANGED });
    const missing = await updatePortalAgencyPlaybook({ about: "Mine" });
    expect(missing).toEqual({ ok: false, error: PLAYBOOK_CHANGED });
    expect(agencyUpdateMany).not.toHaveBeenCalled();
  });

  it("intake link acts on the session agency; a MEMBER is refused", async () => {
    await expect(rotatePortalIntakeLink()).resolves.toEqual({ ok: true, url: "https://x/start/tok" });
    portalAuth.mockResolvedValue(member);
    await expect(rotatePortalIntakeLink()).resolves.toEqual({ ok: false, error: TEAM_READ_ONLY });
  });
});

describe("Features for an agency viewer", () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { AgencyFeatures } = require("@/components/admin/agencies/AgencyFeatures") as typeof import("@/components/admin/agencies/AgencyFeatures");
  const base = { id: "agB", features: ["tool:gbp"], connections: [], onPlatform: [], automations: [] };
  const html = (agency: Parameters<typeof AgencyFeatures>[0]["agency"]) =>
    renderToStaticMarkup(createElement(AgencyFeatures, { agency, host: "portal" }));

  it("renders no switches and no Save; an off tool says to contact the account manager", () => {
    const out = html(base);
    expect(out).not.toContain('role="switch"');
    expect(out).not.toContain("Save features");
    expect(out).toContain("Contact your account manager to add this");
  });

  it("a tool that is on but missing its connection shows the reason and a Connect link", () => {
    const out = html(base);
    expect(out).toContain("Won&#x27;t run until the Google Business Profile login is connected.");
    expect(out).toContain(`href="${settingsTabHref("accounts", "GOOGLE_GBP").replace(/&/g, "&amp;")}"`);
  });

  it("no warning when the connection is there", () => {
    const out = html({ ...base, connections: [{ service: "GOOGLE_GBP", status: "CONNECTED" }] });
    expect(out).not.toContain("Won&#x27;t run");
  });
});

describe("the portal's agency data carries no internal name", () => {
  it("selects no name, kind or client count and returns none", async () => {
    agencyFindUnique.mockResolvedValue({ id: "agB", brandName: "Brand", logoUrl: null, reportEmail: null, replyToEmail: null, accentColor: null, features: [] });
    const prisma = jest.requireMock("@/lib/prisma").default;
    prisma.agencyConnection = { findMany: jest.fn(async () => []) };
    prisma.automation = { findMany: jest.fn(async () => []) };
    jest.doMock("@/lib/agencies/grey-services", () => ({ greyServices: async () => [], connectionNeedsReconnect: () => false }));
    const { loadPortalAgencySettings } = await import("@/lib/agencies/portal-settings-data");
    const data = await loadPortalAgencySettings("agB");
    const select = agencyFindUnique.mock.calls[0][0].select;
    expect(select).not.toHaveProperty("name");
    expect(select).not.toHaveProperty("kind");
    expect(data).not.toHaveProperty("name");
    expect(JSON.stringify(data)).not.toContain("Internal");
  });
});
