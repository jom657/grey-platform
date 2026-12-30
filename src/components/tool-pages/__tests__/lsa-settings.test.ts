/**
 * @jest-environment node
 */
// The Clients tab's settings dialog: a team ADMIN / MANAGER (host "team") loads and saves through the
// team actions, so the team-only switches they see actually save; everyone else goes through the portal
// action. Whichever host, the viewer can switch the account on or off.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

jest.mock("next/navigation", () => ({ useRouter: () => ({ refresh: jest.fn() }) }));
jest.mock("next/link", () => ({ __esModule: true, default: () => null }));
const team = {
  getLsaConfig: jest.fn(async () => null),
  upsertLsaConfig: jest.fn(async () => ({ ok: true })),
  toggleLsaAutomation: jest.fn(async () => ({ ok: true })),
  sendClientLsaWeeklyReportNow: jest.fn(async () => ({ ok: true, sent: true })),
  analyzeClientLsaLeads: jest.fn(async () => ({ ok: true, proposed: 2 })),
};
jest.mock("@/actions/lsa-automation", () => ({
  getLsaConfig: (...a: unknown[]) => (team.getLsaConfig as jest.Mock)(...a),
  upsertLsaConfig: (...a: unknown[]) => (team.upsertLsaConfig as jest.Mock)(...a),
  toggleLsaAutomation: (...a: unknown[]) => (team.toggleLsaAutomation as jest.Mock)(...a),
  sendClientLsaWeeklyReportNow: (...a: unknown[]) => (team.sendClientLsaWeeklyReportNow as jest.Mock)(...a),
  analyzeClientLsaLeads: (...a: unknown[]) => (team.analyzeClientLsaLeads as jest.Mock)(...a),
}));
jest.mock("sonner", () => ({ toast: { success: jest.fn(), error: jest.fn() } }));
const portal = {
  getPortalLsaSettings: jest.fn(async () => null),
  savePortalLsaSettings: jest.fn(async () => ({ ok: true })),
  runPortalLsaNow: jest.fn(),
};
jest.mock("@/actions/portal-tools/lsa", () => ({
  getPortalLsaSettings: (...a: unknown[]) => (portal.getPortalLsaSettings as jest.Mock)(...a),
  savePortalLsaSettings: (...a: unknown[]) => (portal.savePortalLsaSettings as jest.Mock)(...a),
  runPortalLsaNow: (...a: unknown[]) => (portal.runPortalLsaNow as jest.Mock)(...a),
}));
const tableProps: Record<string, unknown>[] = [];
jest.mock("../ToolClientsTable", () => ({
  ...jest.requireActual("../ToolClientsTable"),
  ToolClientsTable: (p: Record<string, unknown>) => {
    tableProps.push(p);
    return null;
  },
}));
const dialogProps: Record<string, unknown>[] = [];
jest.mock("../lsa/LsaConfigDialog", () => ({
  ...jest.requireActual("../lsa/LsaConfigDialog"),
  LsaConfigDialog: (p: Record<string, unknown>) => {
    dialogProps.push(p);
    return null;
  },
}));

import { LsaClientsTab } from "../lsa/LsaClientsTab";
import { LSA_STARTER_TEMPLATE, type LsaConfigActions, type LsaConfigPatch } from "../lsa/LsaConfigDialog";

const row = { clientAccountId: "cA", businessName: "Alpha", status: "on" as const, problem: null, fixHref: null, last: null, next: null, mode: "Auto-reply", rowKey: "111" };
const paged = { items: [row], page: 1, pages: 1, total: 1 };
const patch = { initialTemplate: "Hi", followups: [], businessHours: null, timezone: "America/New_York", alertsEnabled: true, enabled: true } as LsaConfigPatch;

function open(host: "team" | "portal") {
  dialogProps.length = 0;
  renderToStaticMarkup(createElement(LsaClientsTab, { paged, canWrite: true, canRunNow: false, host, openSettings: "111" }));
  const p = dialogProps.at(-1)!;
  return { props: p, actions: p.actions as LsaConfigActions };
}

beforeEach(() => jest.clearAllMocks());

it("team host: loads and saves through the team actions, then switches the account on or off", async () => {
  const { props, actions } = open("team");
  expect(props).toMatchObject({ host: "team", showEnabledSwitch: true });
  await actions.load();
  expect(team.getLsaConfig).toHaveBeenCalledWith("111");
  expect(await actions.save(patch)).toEqual({ ok: true });
  const { enabled, ...rest } = patch;
  expect(team.upsertLsaConfig).toHaveBeenCalledWith({ ...rest, lsaCustomerId: "111" });
  expect(team.toggleLsaAutomation).toHaveBeenCalledWith("111", enabled);
  expect(portal.savePortalLsaSettings).not.toHaveBeenCalled();
  expect(portal.getPortalLsaSettings).not.toHaveBeenCalled();
});

it("team host: a refused save doesn't switch anything", async () => {
  team.upsertLsaConfig.mockResolvedValueOnce({ error: "An initial reply template is required" } as never);
  const { actions } = open("team");
  expect(await actions.save(patch)).toEqual({ error: "An initial reply template is required" });
  expect(team.toggleLsaAutomation).not.toHaveBeenCalled();
});

it("portal host: loads and saves through the portal action, with the on/off switch", async () => {
  const { props, actions } = open("portal");
  expect(props).toMatchObject({ host: "portal", showEnabledSwitch: true });
  await actions.load();
  expect(portal.getPortalLsaSettings).toHaveBeenCalledWith("111");
  await actions.save(patch);
  expect(portal.savePortalLsaSettings).toHaveBeenCalledWith("111", patch);
  expect(team.upsertLsaConfig).not.toHaveBeenCalled();
  expect(team.toggleLsaAutomation).not.toHaveBeenCalled();
});

it("the starter reply has no placeholders (nothing fills them in; the drafter may send it as is)", () => {
  expect(LSA_STARTER_TEMPLATE).not.toMatch(/[{}]/);
  expect(LSA_STARTER_TEMPLATE.length).toBeGreaterThan(10);
});

describe("team-only LSA controls (Task 10 I1)", () => {
  type El = { type: unknown; props: Record<string, unknown> & { children?: unknown } };
  /** Elements of a row's menu (function components are not rendered). */
  const flat = (n: unknown, out: El[] = []): El[] => {
    if (Array.isArray(n)) n.forEach((x) => flat(x, out));
    else if (n && typeof n === "object" && "props" in n) {
      out.push(n as El);
      flat((n as El).props.children, out);
    }
    return out;
  };
  const rowMenu = (host: "team" | "portal") => {
    tableProps.length = 0;
    renderToStaticMarkup(createElement(LsaClientsTab, { paged, canWrite: true, canRunNow: false, host }));
    const menu = tableProps.at(-1)!.endActions as ((r: typeof row) => unknown) | undefined;
    return menu ? flat(menu(row)) : [];
  };
  const analyzeButton = (els: El[]) => els.find((e) => e.props.onSelect && flat(e.props.children).some((c) => c.props.children === "Analyze leads"));

  it("team host: the settings dialog can send the weekly report now", async () => {
    const { actions } = open("team");
    expect(actions.sendWeeklyReport).toBeDefined();
    await actions.sendWeeklyReport!();
    expect(team.sendClientLsaWeeklyReportNow).toHaveBeenCalledWith("111");
  });

  it("portal host (agency users and MEMBER): no weekly report button", () => {
    expect(open("portal").actions.sendWeeklyReport).toBeUndefined();
  });

  it("team host: each row's menu has Analyze leads, which runs the team action for that LSA id", async () => {
    const btn = analyzeButton(rowMenu("team"));
    expect(btn).toBeDefined();
    (btn!.props.onSelect as () => void)();
    expect(team.analyzeClientLsaLeads).toHaveBeenCalledWith("111");
  });

  it("portal host: no Analyze leads", () => {
    expect(analyzeButton(rowMenu("portal"))).toBeUndefined();
  });
});
