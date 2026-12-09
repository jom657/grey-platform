/**
 * @jest-environment node
 */
import type { ReactElement } from "react";

const portalAuth = jest.fn();
jest.mock("@/lib/auth", () => ({ portalAuth }));
jest.mock("next/navigation", () => ({
  redirect: jest.fn((to: string) => {
    throw new Error(`redirect:${to}`);
  }),
  notFound: jest.fn(() => {
    throw new Error("notFound");
  }),
}));
const loadTeamAgency = jest.fn(async () => ({ agency: { id: "agA" }, reportingLogins: [] }));
jest.mock("@/lib/agencies/team-portal", () => ({ loadTeamAgency: (...a: unknown[]) => (loadTeamAgency as unknown as (...x: unknown[]) => unknown)(...a) }));
const loadPortalAgencySettings = jest.fn(async () => ({ id: "agA", connections: [], onPlatform: [] }));
const loadPortalAccounts = jest.fn(async () => ({ agency: { id: "agA", connections: [], onPlatform: [], whatsappMode: null }, reportingLogins: [] }));
jest.mock("@/lib/agencies/portal-settings-data", () => ({
  loadPortalAgencySettings: (...a: unknown[]) => (loadPortalAgencySettings as unknown as (...x: unknown[]) => unknown)(...a),
  loadPortalAccounts: (...a: unknown[]) => (loadPortalAccounts as unknown as (...x: unknown[]) => unknown)(...a),
}));
const readPlaybook = jest.fn(async () => ({}));
jest.mock("@/lib/agencies/playbook", () => ({ readAgencyPlaybook: (...a: unknown[]) => (readPlaybook as unknown as (...x: unknown[]) => unknown)(...a) }));
jest.mock("@/actions/portal-agency-users", () => ({ listPortalAgencyUsers: jest.fn(async () => []) }));
jest.mock("@/components/portal/settings/AgencyTeamTab", () => ({ AgencyTeamTab: function AgencyTeamTab() { return null; } }));
function Stub() {
  return null;
}
jest.mock("@/components/admin/agencies/AgencyDetail", () => ({ AgencyHeader: function AgencyHeader() { return null; }, AgencyAccounts: function AgencyAccounts() { return null; }, AgencySettings: function AgencySettings() { return null; } }));
jest.mock("@/components/admin/agencies/AgencyFeatures", () => ({ AgencyFeatures: function AgencyFeatures() { return null; } }));
jest.mock("@/components/admin/agencies/AgencyIntakeSection", () => ({ AgencyIntakeSection: function AgencyIntakeSection() { return null; } }));
jest.mock("@/components/admin/agencies/AgencyPlaybookCard", () => ({ AgencyPlaybookCard: function AgencyPlaybookCard() { return null; } }));
void Stub;

import Page from "../settings/page";
import AccountsPage from "../accounts/page";

const ADMIN = { viewer: "team", canWrite: true, agencyId: "agA" };

function names(node: unknown, out: string[] = []): string[] {
  if (Array.isArray(node)) node.forEach((n) => names(n, out));
  else if (node && typeof node === "object" && "type" in node) {
    const el = node as ReactElement<{ children?: unknown }>;
    if (typeof el.type === "function") out.push((el.type as { name: string }).name);
    names(el.props?.children, out);
  }
  return out;
}
const render = async (tab?: string) => names(await Page({ searchParams: Promise.resolve({ tab }) }));

beforeEach(() => {
  jest.clearAllMocks();
  portalAuth.mockResolvedValue(ADMIN);
});

describe("portal settings page", () => {
  it("renders each tab's component and loads only its data", async () => {
    expect(await render()).toContain("AgencySettings");
    expect(loadTeamAgency).toHaveBeenCalledTimes(1);
    expect(readPlaybook).not.toHaveBeenCalled();

    jest.clearAllMocks();
    const acc = await render("accounts");
    expect(acc).toEqual(expect.arrayContaining(["AgencyHeader", "AgencyAccounts"]));

    jest.clearAllMocks();
    expect(await render("features")).toContain("AgencyFeatures");

    jest.clearAllMocks();
    expect(await render("playbook")).toContain("AgencyPlaybookCard");
    expect(readPlaybook).toHaveBeenCalledWith("agA");
    expect(loadTeamAgency).not.toHaveBeenCalled();

    jest.clearAllMocks();
    expect(await render("intake")).toContain("AgencyIntakeSection");
    expect(loadTeamAgency).not.toHaveBeenCalled();
    expect(readPlaybook).not.toHaveBeenCalled();

    const team = await render("team");
    expect(team).toContain("AgencyTeamTab");
    expect(team).not.toContain("AgencySettings");
    expect(loadTeamAgency).not.toHaveBeenCalled();
  });

  it("agency viewers and team members get the portal view: own data, portal accounts, no team loader", async () => {
    for (const me of [
      { viewer: "agency", canWrite: true, agencyId: "agA" },
      { viewer: "team", canWrite: false, agencyId: "agA" },
    ]) {
      jest.clearAllMocks();
      portalAuth.mockResolvedValue(me);
      expect(await render()).toContain("AgencySettings");
      const acc = await render("accounts");
      expect(acc).toContain("AgencyAccounts");
      expect(acc).not.toContain("AgencyHeader");
      expect(loadPortalAccounts).toHaveBeenCalledWith("agA");
      expect(await render("features")).toContain("AgencyFeatures");
      expect(await render("playbook")).toContain("AgencyPlaybookCard");
      expect(await render("intake")).toContain("AgencyIntakeSection");
      expect(loadPortalAgencySettings).toHaveBeenCalledWith("agA");
      expect(loadTeamAgency).not.toHaveBeenCalled();
    }
  });

  it("/portal/accounts redirects into settings, keeping params", async () => {
    await expect(AccountsPage({ searchParams: Promise.resolve({ focus: "GOOGLE_GBP", google: "ok" }) })).rejects.toThrow(
      "redirect:/portal/settings?focus=GOOGLE_GBP&google=ok&tab=accounts",
    );
  });
});
