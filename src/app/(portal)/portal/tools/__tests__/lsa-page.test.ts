/**
 * @jest-environment node
 */
import type { ReactElement } from "react";

const portalAuth = jest.fn();
jest.mock("@/lib/auth", () => ({ portalAuth: () => portalAuth() }));
jest.mock("next/navigation", () => ({
  redirect: jest.fn((to: string) => {
    throw new Error(`redirect:${to}`);
  }),
  notFound: jest.fn(() => {
    throw new Error("notFound");
  }),
}));
const getPortalLsaPage = jest.fn();
const getPortalLsaAccount = jest.fn();
const getPortalLsaLead = jest.fn();
const listPortalLsaLeads = jest.fn();
/** Bound portal actions: `.bind` records the id they were bound to. */
const action = (name: string) => {
  const fn = jest.fn();
  Object.defineProperty(fn, "name", { value: name });
  fn.bind = (_this: unknown, id: string) => ({ action: name, id }) as never;
  return fn;
};
jest.mock("@/actions/portal-tools/lsa", () => ({
  getPortalLsaPage: (...a: unknown[]) => getPortalLsaPage(...a),
  getPortalLsaAccount: (...a: unknown[]) => getPortalLsaAccount(...a),
  listPortalLsaLeads: Object.assign((...a: unknown[]) => listPortalLsaLeads(...a), { bind: (_t: unknown, id: string) => ({ action: "listPortalLsaLeads", id }) }),
  getPortalLsaLead: Object.assign((...a: unknown[]) => getPortalLsaLead(...a), { bind: (_t: unknown, id: string) => ({ action: "getPortalLsaLead", id }) }),
  addPortalLsaClients: jest.fn(),
  getPortalLsaLeadThread: action("getPortalLsaLeadThread"),
  markPortalLsaRead: action("markPortalLsaRead"),
  sendPortalLsaReply: action("sendPortalLsaReply"),
  setPortalLsaLeadStatus: action("setPortalLsaLeadStatus"),
  submitPortalLsaProposal: action("submitPortalLsaProposal"),
  dismissPortalLsaProposal: action("dismissPortalLsaProposal"),
  submitPortalLsaFeedback: action("submitPortalLsaFeedback"),
}));
// Client components: stubs, so only the props the page passes are checked.
jest.mock("@/components/tool-pages/lsa/LsaProposalQueue", () => ({ LsaProposalQueue: function LsaProposalQueue() { return null; } }));
jest.mock("@/components/tool-pages/lsa/LsaHistory", () => ({ LsaHistory: function LsaHistory() { return null; } }));
jest.mock("@/components/tool-pages/lsa/LsaClientsTab", () => ({ LsaClientsTab: function LsaClientsTab() { return null; } }));
jest.mock("@/components/tool-pages/AddClientsDialog", () => ({ AddClientsDialog: function AddClientsDialog() { return null; } }));
jest.mock("@/components/tools/lsa/ClientLeadsView", () => ({ ClientLeadsView: function ClientLeadsView() { return null; } }));
jest.mock("@/components/tools/lsa/LeadDetailView", () => ({ LeadDetailView: function LeadDetailView() { return null; } }));
// Never the team's actions on a portal page.
jest.mock("@/actions/lsa-automation", () => {
  throw new Error("the portal must not import the team LSA actions");
});

import Page from "../lsa/page";
import LeadsPage from "../lsa/[lsaCustomerId]/page";
import LeadPage from "../lsa/[lsaCustomerId]/leads/[leadId]/page";

type El = ReactElement<Record<string, unknown> & { children?: unknown }>;

function elements(node: unknown, out: El[] = []): El[] {
  if (Array.isArray(node)) node.forEach((n) => elements(n, out));
  else if (node && typeof node === "object" && "type" in node) {
    const el = node as El;
    out.push(el);
    for (const [k, v] of Object.entries(el.props ?? {})) if (k === "children" || k === "header") elements(v, out);
  }
  return out;
}
const named = (els: El[], name: string) => els.filter((e) => typeof e.type === "function" && (e.type as { name: string }).name === name);

const data = (over: Record<string, unknown> = {}) => ({
  featureOn: true,
  tab: "clients",
  canRunNow: false,
  canWrite: true,
  host: "portal",
  data: {
    counts: { review: 0, clients: 1, history: 0 },
    clients: { items: [], page: 1, pages: 1, total: 1 },
    candidates: [],
  },
  ...over,
});
const render = async (sp: Record<string, string> = {}) => elements(await Page({ searchParams: Promise.resolve(sp) }));
const agency = { viewer: "agency", agencyId: "agA", userId: "u1", agencyRole: "OWNER", canWrite: true };

beforeEach(() => {
  jest.clearAllMocks();
  portalAuth.mockResolvedValue(agency);
});

it("renders FeatureNotEnabled when tool:lsa is off", async () => {
  getPortalLsaPage.mockResolvedValue({ featureOn: false });
  const els = await render();
  expect(named(els, "FeatureNotEnabled")[0].props.hint).toBe("Ask your account manager to turn it on.");
  expect(named(els, "ToolPageShell")).toHaveLength(0);
});

it("passes Run now, the host and ?settings= to the Clients tab", async () => {
  getPortalLsaPage.mockResolvedValue(data());
  expect(named(await render({ tab: "clients", settings: "111" }), "LsaClientsTab")[0].props).toMatchObject({
    canRunNow: false,
    canWrite: true,
    host: "portal",
    openSettings: "111",
  });
});

it("passes the tab and page through and renders that tab only", async () => {
  getPortalLsaPage.mockResolvedValue(
    data({ tab: "review", data: { counts: { review: 1, clients: 1, history: 0 }, review: { items: [], page: 1, pages: 1, total: 1 }, candidates: [] } }),
  );
  const els = await render({ tab: "review", page: "1" });
  expect(getPortalLsaPage).toHaveBeenCalledWith("review", "1");
  expect(named(els, "ToolPageShell")[0].props).toMatchObject({ title: "Local Services Ads", tab: "review" });
  expect(named(els, "LsaProposalQueue")).toHaveLength(1);
  expect(named(els, "LsaClientsTab")).toHaveLength(0);
  expect(named(els, "LsaHistory")).toHaveLength(0);
});

it("a read-only MEMBER gets Add clients disabled", async () => {
  portalAuth.mockResolvedValue({ viewer: "team", agencyId: "agA", userId: "m1", teamRole: "MEMBER", canWrite: false });
  getPortalLsaPage.mockResolvedValue(data({ canWrite: false }));
  expect(named(await render(), "AddClientsDialog")[0].props.disabledReason).toBe("Only admins and managers can change this");
});

it("redirects without a session", async () => {
  portalAuth.mockResolvedValue(null);
  await expect(render()).rejects.toThrow("redirect:/client-login");
});

describe("the leads inbox and a lead", () => {
  it("another agency's account is a 404 and loads no leads", async () => {
    getPortalLsaAccount.mockResolvedValue(null);
    await expect(LeadsPage({ params: Promise.resolve({ lsaCustomerId: "999" }) })).rejects.toThrow("notFound");
    expect(listPortalLsaLeads).not.toHaveBeenCalled();
    await expect(LeadPage({ params: Promise.resolve({ lsaCustomerId: "999", leadId: "L1" }) })).rejects.toThrow("notFound");
    expect(getPortalLsaLead).not.toHaveBeenCalled();
  });

  it("a lead outside the account is a 404", async () => {
    getPortalLsaAccount.mockResolvedValue({ lsaCustomerId: "111", businessName: "Alpha" });
    getPortalLsaLead.mockResolvedValue(null);
    await expect(LeadPage({ params: Promise.resolve({ lsaCustomerId: "111", leadId: "LB" }) })).rejects.toThrow("notFound");
  });

  it("the inbox gets the portal actions bound to the account and the portal base path", async () => {
    getPortalLsaAccount.mockResolvedValue({ lsaCustomerId: "111", businessName: "Alpha" });
    listPortalLsaLeads.mockResolvedValue([]);
    const view = named(elements(await LeadsPage({ params: Promise.resolve({ lsaCustomerId: "111-" }) })), "ClientLeadsView")[0];
    expect(view.props).toMatchObject({ lsaCustomerId: "111", basePath: "/portal/tools/lsa", markReadOnOpen: true });
    const actions = view.props.actions as Record<string, { action: string; id: string }>;
    expect(actions.reply).toEqual({ action: "sendPortalLsaReply", id: "111" });
    expect(actions.load).toEqual({ action: "listPortalLsaLeads", id: "111" });
    // Team-only actions are left out.
    expect(actions.reconcile).toBeUndefined();
    expect(actions.transcribeCall).toBeUndefined();
  });

  it("a read-only MEMBER sees the lead without the buttons", async () => {
    portalAuth.mockResolvedValue({ viewer: "team", agencyId: "agA", userId: "m1", teamRole: "MEMBER", canWrite: false });
    getPortalLsaAccount.mockResolvedValue({ lsaCustomerId: "111", businessName: "Alpha" });
    getPortalLsaLead.mockResolvedValue({ id: "L1", messages: [] });
    const view = named(elements(await LeadPage({ params: Promise.resolve({ lsaCustomerId: "111", leadId: "L1" }) })), "LeadDetailView")[0];
    expect(view.props).toMatchObject({ readOnly: true, basePath: "/portal/tools/lsa" });
    expect(getPortalLsaLead).toHaveBeenCalledWith("111", "L1");
  });
});
