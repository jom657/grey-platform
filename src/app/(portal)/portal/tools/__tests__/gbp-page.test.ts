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
}));
const getPortalGbpPage = jest.fn();
jest.mock("@/actions/portal-tools/gbp", () => ({
  getPortalGbpPage: (...a: unknown[]) => getPortalGbpPage(...a),
  addPortalGbpClients: jest.fn(),
}));
// Client components: stubs, so only the props the page passes are checked.
jest.mock("@/components/tool-pages/gbp/GbpReviewQueue", () => ({ GbpReviewQueue: function GbpReviewQueue() { return null; } }));
jest.mock("@/components/tool-pages/gbp/GbpHistory", () => ({ GbpHistory: function GbpHistory() { return null; } }));
jest.mock("@/components/tool-pages/gbp/GbpClientsTab", () => ({ GbpClientsTab: function GbpClientsTab() { return null; } }));
jest.mock("@/components/tool-pages/AddClientsDialog", () => ({ AddClientsDialog: function AddClientsDialog() { return null; } }));

import Page from "../gbp/page";

type El = ReactElement<Record<string, unknown> & { children?: unknown }>;

/** Every element in the tree (function components are not rendered, only their props kept). */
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
    clients: { items: [{ clientAccountId: "c1", businessName: "Alpha", status: "on", problem: null, fixHref: null, last: null, next: null, mode: "Replies by hand" }], page: 1, pages: 1, total: 1 },
    candidates: [],
  },
  ...over,
});
const render = async (sp: Record<string, string> = {}) => elements(await Page({ searchParams: Promise.resolve(sp) }));

beforeEach(() => {
  jest.clearAllMocks();
  portalAuth.mockResolvedValue({ viewer: "agency", agencyId: "agA", userId: "u1", agencyRole: "OWNER", canWrite: true });
});

it("renders FeatureNotEnabled when tool:gbp is off", async () => {
  getPortalGbpPage.mockResolvedValue({ featureOn: false });
  const els = await render();
  expect(named(els, "FeatureNotEnabled")).toHaveLength(1);
  expect(named(els, "ToolPageShell")).toHaveLength(0);
  // Agency users are told who can turn it on, not pointed at the team's settings.
  expect(named(els, "FeatureNotEnabled")[0].props.hint).toBe("Ask your account manager to turn it on.");
});

it("hides Run now for an agency user without run:gbp and shows it for the team", async () => {
  getPortalGbpPage.mockResolvedValue(data({ canRunNow: false }));
  expect(named(await render({ tab: "clients" }), "GbpClientsTab")[0].props).toMatchObject({ canRunNow: false, canWrite: true, host: "portal" });

  portalAuth.mockResolvedValue({ viewer: "team", agencyId: "agA", userId: "t1", teamRole: "ADMIN", canWrite: true });
  getPortalGbpPage.mockResolvedValue(data({ canRunNow: true, host: "team" }));
  expect(named(await render({ tab: "clients" }), "GbpClientsTab")[0].props).toMatchObject({ canRunNow: true, host: "team" });
});

it("passes the tab and page through and renders that tab only", async () => {
  getPortalGbpPage.mockResolvedValue(
    data({ tab: "history", data: { counts: { review: 0, clients: 1, history: 1 }, history: { items: [], page: 2, pages: 2, total: 51 }, candidates: [] } }),
  );
  const els = await render({ tab: "history", page: "2" });
  expect(getPortalGbpPage).toHaveBeenCalledWith("history", "2");
  expect(named(els, "ToolPageShell")[0].props).toMatchObject({ title: "Business Profile", tab: "history" });
  expect(named(els, "GbpHistory")).toHaveLength(1);
  expect(named(els, "GbpClientsTab")).toHaveLength(0);
  expect(named(els, "GbpReviewQueue")).toHaveLength(0);
});

it("a read-only MEMBER gets the Turn on clients button disabled with the read-only note", async () => {
  portalAuth.mockResolvedValue({ viewer: "team", agencyId: "agA", userId: "m1", teamRole: "MEMBER", canWrite: false });
  getPortalGbpPage.mockResolvedValue(data({ canWrite: false }));
  const add = named(await render(), "AddClientsDialog")[0];
  expect(add.props.disabledReason).toBe("Only admins and managers can change this");
});

it("redirects without a session", async () => {
  portalAuth.mockResolvedValue(null);
  await expect(render()).rejects.toThrow("redirect:/client-login");
  expect(getPortalGbpPage).not.toHaveBeenCalled();
});
