/**
 * @jest-environment node
 *
 * Client access page, agency side (Task 7): team and portal actions for the Access panel and the
 * "Email link" send. Two agencies: A owns client cA, B owns client cB. The send runs through the
 * real sendEmail with Gmail mocked at the bottom, so OUTBOUND_MODE=off is exercised end to end.
 */
import { renderToStaticMarkup } from "react-dom/server";
import type { ReactElement } from "react";

const clients: Record<string, { id: string; agencyId: string; contactEmail: string | null; ccEmails: string[]; businessName: string; contactName: string | null }> = {
  cA: { id: "cA", agencyId: "A", contactEmail: "owner@a-client.test", ccEmails: ["office@a-client.test"], businessName: "Alpha Plumbing", contactName: "Ann" },
  cB: { id: "cB", agencyId: "B", contactEmail: "owner@b-client.test", ccEmails: [], businessName: "Bravo Roofing", contactName: null },
  cNoMail: { id: "cNoMail", agencyId: "A", contactEmail: null, ccEmails: [], businessName: "No Mail Co", contactName: null },
};

jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: {
    clientAccount: {
      findUnique: jest.fn(async ({ where }: { where: { id: string } }) => clients[where.id] ?? null),
    },
  },
}));
// tenantDb(agencyId) only ever sees that agency's clients.
const tenantDb = jest.fn((agencyId: string) => ({
  clientAccount: {
    findFirst: jest.fn(async ({ where }: { where: { id: string } }) => {
      const c = clients[where.id];
      return c && c.agencyId === agencyId ? c : null;
    }),
  },
}));
jest.mock("@/lib/tenant/db", () => ({ tenantDb }));

const portalAuth = jest.fn();
const authFn = jest.fn();
jest.mock("@/lib/auth", () => ({ portalAuth, auth: authFn, agencyAuth: jest.fn() }));
const requireAdminOrManager = jest.fn();
jest.mock("@/lib/agents/auth", () => ({ requireAdminOrManager }));
const teamMayConnectReportingLogin = jest.fn();
jest.mock("@/lib/agency-workspace/team-access", () => ({ teamMayConnectReportingLogin }));
const revalidatePath = jest.fn();
jest.mock("next/cache", () => ({ revalidatePath }));

const linkCreatedAt = new Date("2026-12-01T10:00:00Z");
const issueAccessLink = jest.fn(async (clientAccountId: string) => ({ id: "l-new", url: `https://app.test/access/new-${clientAccountId}` }));
const currentAccessLink = jest.fn(async (_agencyId: string, clientAccountId: string) => ({
  id: "l1",
  url: `https://app.test/access/tok-${clientAccountId}`,
  createdAt: linkCreatedAt,
  lastOpenedAt: null,
}));
const revokeAccessLinks = jest.fn();
jest.mock("@/lib/client-access/links", () => ({ issueAccessLink, currentAccessLink, revokeAccessLinks }));

const view = (item: string, state: string, target: Record<string, unknown>, detail: string | null = null) => ({
  item, state, detail, target: { item, ...target }, doneAt: null, skippedByClient: false, adsCustomerId: null,
});
const ITEMS = [
  view("GBP", "DONE", { kind: "email", email: "seo@acme.test", agencyLoginId: "g1" }),
  view("GSC", "WAITING", { kind: "waiting", agencyReason: "Connect a Google reporting login" }),
  view("WORDPRESS", "PROBLEM", { kind: "email", email: "seo@acme.test" }, "Login no longer works"),
];
const loadAccessItems = jest.fn(async () => ITEMS);
const setItemSkipped = jest.fn();
const resetItem = jest.fn();
jest.mock("@/lib/client-access/items", () => ({
  loadAccessItems,
  setItemSkipped,
  resetItem,
  accessSummary: jest.requireActual("@/lib/client-access/items").accessSummary,
}));
const checkAccess = jest.fn(async () => ITEMS);
jest.mock("@/lib/client-access/verify", () => ({ checkAccess }));

// ---- the send path: real sendEmail, Gmail mocked ----
type GmailOpts = { to: string | string[]; cc?: string[]; subject: string; react: ReactElement };
const sendEmailViaGmail = jest.fn<Promise<{ success: boolean; messageId: string }>, [GmailOpts]>(async () => ({ success: true, messageId: "m1" }));
jest.mock("@/lib/gmail", () => ({ sendEmailViaGmail }));
const pickSender = jest.fn(async () => ({
  kind: "GREY_AS_AGENCY",
  agencyId: "A",
  sender: { auth: {}, fromEmail: "grey@sender.test", fromName: "Acme Marketing" },
  fromName: "Acme Marketing",
  replyTo: "hello@acme.test",
}));
jest.mock("@/lib/platform/sender", () => ({ ...jest.requireActual("@/lib/platform/sender"), pickSender }));
jest.mock("@/lib/agencies/recipients", () => ({ findBlockedRecipients: jest.fn(async () => new Set()) }));
const clientEmailGate = jest.fn(async () => ({ open: true }));
jest.mock("@/lib/agencies/client-email-notice", () => ({ clientEmailGate }));
const brandForContext = jest.fn(async () => ({ name: "Acme Marketing", logoUrl: null }));
jest.mock("@/lib/platform/agency-brand", () => ({ brandForContext }));

import {
  getPortalAccessPanel,
  getTeamAccessPanel,
  portalEmailAccessLink,
  portalNewAccessLink,
  portalResetAccessItem,
  portalSetAccessItemOff,
  teamEmailAccessLink,
  teamNewAccessLink,
  teamResetAccessItem,
  teamSetAccessItemOff,
} from "../client-access";

const staff = (agencyId: string) => ({ agencyId, userId: "u-" + agencyId, agencyRole: "STAFF", viewer: "agency", canWrite: true });
const member = (agencyId: string) => ({ agencyId, viewer: "team", userId: "admin1", teamRole: "MEMBER", canWrite: false });

const ORIGINAL_MODE = process.env.OUTBOUND_MODE;
beforeEach(() => {
  jest.clearAllMocks();
  process.env.OUTBOUND_MODE = "live";
  process.env.PLATFORM_NAME = "Grey Portal";
  portalAuth.mockResolvedValue(null);
  authFn.mockResolvedValue(null);
  requireAdminOrManager.mockResolvedValue({ userId: "admin", role: "ADMIN" });
  teamMayConnectReportingLogin.mockResolvedValue(true);
});
afterAll(() => {
  process.env.OUTBOUND_MODE = ORIGINAL_MODE;
});

const NO_WRITES = () => {
  expect(issueAccessLink).not.toHaveBeenCalled();
  expect(revokeAccessLinks).not.toHaveBeenCalled();
  expect(setItemSkipped).not.toHaveBeenCalled();
  expect(resetItem).not.toHaveBeenCalled();
  expect(sendEmailViaGmail).not.toHaveBeenCalled();
};

describe("panel data", () => {
  it("team panel: link, rows with title and agency hint, summary, contact email", async () => {
    const r = await getTeamAccessPanel("A", "cA");
    expect(r).toEqual({
      ok: true,
      panel: {
        link: { url: "https://app.test/access/tok-cA", createdAt: linkCreatedAt.toISOString(), lastOpenedAt: null },
        items: [
          expect.objectContaining({ item: "GBP", title: "Google Business Profile", agencyHint: null }),
          expect.objectContaining({ item: "GSC", title: "Search Console", agencyHint: "Connect a Google reporting login" }),
          expect.objectContaining({ item: "WORDPRESS", title: "WordPress website", agencyHint: "Login no longer works" }),
        ],
        summary: { done: 1, offered: 3 },
        contactEmail: "owner@a-client.test",
      },
    });
    expect(loadAccessItems).toHaveBeenCalledWith("A", "cA");
    expect(checkAccess).not.toHaveBeenCalled();
  });

  it("getting the panel issues a link when the client has none", async () => {
    currentAccessLink.mockResolvedValueOnce(null as never);
    const r = await getTeamAccessPanel("A", "cA");
    expect(issueAccessLink).toHaveBeenCalledWith("cA", "A", "admin");
    expect(r).toMatchObject({ ok: true, panel: { link: { url: "https://app.test/access/new-cA", lastOpenedAt: null } } });
  });

  it("refresh forces a check of the client's rows", async () => {
    portalAuth.mockResolvedValue(staff("A"));
    const r = await getPortalAccessPanel("cA", true);
    expect(r).toMatchObject({ ok: true });
    expect(checkAccess).toHaveBeenCalledWith("cA", { force: true });
    expect(revalidatePath).toHaveBeenCalledWith("/portal/clients/cA");
  });
});

describe("load failures", () => {
  it("a database or decrypt failure while building the panel answers ok:false (team and portal), never throws", async () => {
    const err = jest.spyOn(console, "error").mockImplementation(() => {});
    loadAccessItems.mockRejectedValueOnce(new Error("connection terminated") as never);
    await expect(getTeamAccessPanel("A", "cA")).resolves.toEqual({ ok: false, error: expect.stringMatching(/isn't available/) });
    portalAuth.mockResolvedValue(staff("A"));
    currentAccessLink.mockRejectedValueOnce(new Error("Unsupported state") as never);
    await expect(getPortalAccessPanel("cA")).resolves.toEqual({ ok: false, error: expect.stringMatching(/isn't available/) });
    checkAccess.mockRejectedValueOnce(new Error("boom") as never);
    await expect(getPortalAccessPanel("cA", true)).resolves.toMatchObject({ ok: false });
    err.mockRestore();
  });

  it("a Next redirect (signed out) is not swallowed", async () => {
    const redirect = Object.assign(new Error("NEXT_REDIRECT"), { digest: "NEXT_REDIRECT;replace;/login;307;" });
    requireAdminOrManager.mockRejectedValueOnce(redirect);
    await expect(getTeamAccessPanel("A", "cA")).rejects.toBe(redirect);
  });
});

describe("tenant isolation", () => {
  it("agency B's portal user can't read or change agency A's client access", async () => {
    portalAuth.mockResolvedValue(staff("B"));
    const forbidden = { ok: false, error: "Forbidden" };
    await expect(getPortalAccessPanel("cA")).resolves.toEqual(forbidden);
    await expect(getPortalAccessPanel("cA", true)).resolves.toEqual(forbidden);
    await expect(portalNewAccessLink("cA")).resolves.toEqual(forbidden);
    await expect(portalEmailAccessLink("cA")).resolves.toEqual(forbidden);
    await expect(portalSetAccessItemOff("cA", "GBP", true)).resolves.toEqual(forbidden);
    await expect(portalResetAccessItem("cA", "GBP")).resolves.toEqual(forbidden);
    NO_WRITES();
    expect(loadAccessItems).not.toHaveBeenCalled();
    expect(checkAccess).not.toHaveBeenCalled();
    expect(currentAccessLink).not.toHaveBeenCalled();
  });

  it("agency B's portal user can act on their own client", async () => {
    portalAuth.mockResolvedValue(staff("B"));
    await expect(portalSetAccessItemOff("cB", "GBP", true)).resolves.toMatchObject({ ok: true });
    expect(setItemSkipped).toHaveBeenCalledWith("B", "cB", "GBP", true, "agency");
  });

  it("team action with a mismatched agencyId → not found", async () => {
    const notFound = { ok: false, error: "Not found" };
    await expect(getTeamAccessPanel("B", "cA")).resolves.toEqual(notFound);
    await expect(teamNewAccessLink("B", "cA")).resolves.toEqual(notFound);
    await expect(teamEmailAccessLink("B", "cA")).resolves.toEqual(notFound);
    await expect(teamSetAccessItemOff("B", "cA", "GBP", true)).resolves.toEqual(notFound);
    await expect(teamResetAccessItem("B", "cA", "GBP")).resolves.toEqual(notFound);
    NO_WRITES();
    expect(loadAccessItems).not.toHaveBeenCalled();
  });

  it("a team MEMBER (not ADMIN/MANAGER) is refused", async () => {
    teamMayConnectReportingLogin.mockResolvedValue(false);
    await expect(teamNewAccessLink("A", "cA")).resolves.toEqual({ ok: false, error: "Forbidden" });
    await expect(getTeamAccessPanel("A", "cA")).resolves.toEqual({ ok: false, error: "Forbidden" });
    NO_WRITES();
  });

  it("portal team MEMBER (requirePortalWrite refuses) can read but not write", async () => {
    portalAuth.mockResolvedValue(member("A"));
    await expect(getPortalAccessPanel("cA")).resolves.toMatchObject({ ok: true, panel: { contactEmail: "owner@a-client.test" } });
    const ro = { ok: false, error: "Only admins and managers can change this" };
    await expect(portalNewAccessLink("cA")).resolves.toEqual(ro);
    await expect(portalEmailAccessLink("cA")).resolves.toEqual(ro);
    await expect(portalSetAccessItemOff("cA", "GBP", true)).resolves.toEqual(ro);
    await expect(portalResetAccessItem("cA", "GBP")).resolves.toEqual(ro);
    NO_WRITES();
  });

  it("portal team MEMBER + refresh is refused and never runs checkAccess", async () => {
    portalAuth.mockResolvedValue(member("A"));
    await expect(getPortalAccessPanel("cA", true)).resolves.toEqual({ ok: false, error: "Only admins and managers can change this" });
    expect(checkAccess).not.toHaveBeenCalled();
    expect(loadAccessItems).not.toHaveBeenCalled();
    NO_WRITES();
  });

  it("team refresh (active ADMIN/MANAGER) forces a check of that client only", async () => {
    const r = await getTeamAccessPanel("A", "cA", true);
    expect(r).toMatchObject({ ok: true });
    expect(checkAccess).toHaveBeenCalledTimes(1);
    expect(checkAccess).toHaveBeenCalledWith("cA", { force: true });
    expect(revalidatePath).toHaveBeenCalledWith("/portal/clients/cA");
    expect(revalidatePath).not.toHaveBeenCalledWith(expect.stringMatching(/^\/admin\/agencies/));
  });

  it("a MEMBER read never issues a link (that is a write)", async () => {
    portalAuth.mockResolvedValue(member("A"));
    currentAccessLink.mockResolvedValueOnce(null as never);
    await expect(getPortalAccessPanel("cA")).resolves.toMatchObject({ ok: true, panel: { link: null } });
    expect(issueAccessLink).not.toHaveBeenCalled();
  });
});

describe("writes", () => {
  it("new link revokes and reissues, then revalidates the client page and board", async () => {
    portalAuth.mockResolvedValue(staff("A"));
    const r = await portalNewAccessLink("cA");
    expect(issueAccessLink).toHaveBeenCalledWith("cA", "A", "u-A");
    expect(r).toMatchObject({ ok: true, link: { url: "https://app.test/access/new-cA", lastOpenedAt: null } });
    for (const p of ["/portal/clients/cA", "/portal"]) {
      expect(revalidatePath).toHaveBeenCalledWith(p);
    }
  });

  it("turn off / on and reset go to the item helpers as the agency", async () => {
    await expect(teamSetAccessItemOff("A", "cA", "ADS", false)).resolves.toMatchObject({ ok: true });
    expect(setItemSkipped).toHaveBeenCalledWith("A", "cA", "ADS", false, "agency");
    await expect(teamResetAccessItem("A", "cA", "WORDPRESS")).resolves.toMatchObject({ ok: true });
    expect(resetItem).toHaveBeenCalledWith("A", "cA", "WORDPRESS");
  });

  it("an unknown item is refused", async () => {
    await expect(teamResetAccessItem("A", "cA", "NOPE" as never)).resolves.toEqual({ ok: false, error: "Unknown item" });
    expect(resetItem).not.toHaveBeenCalled();
  });
});

describe("email the link", () => {
  it("email link with OUTBOUND_MODE=off sends nothing", async () => {
    process.env.OUTBOUND_MODE = "off";
    portalAuth.mockResolvedValue(staff("A"));
    const r = await portalEmailAccessLink("cA");
    expect(r).toEqual({ ok: false, error: expect.stringMatching(/safe mode/i) });
    expect(sendEmailViaGmail).not.toHaveBeenCalled();
    const t = await teamEmailAccessLink("A", "cA");
    expect(t).toEqual({ ok: false, error: expect.stringMatching(/safe mode/i) });
    expect(sendEmailViaGmail).not.toHaveBeenCalled();
  });

  it("email uses kind \"requested\" and the client as context", async () => {
    const r = await teamEmailAccessLink("A", "cA");
    expect(r).toEqual({ ok: true, sentTo: "owner@a-client.test" });
    expect(pickSender).toHaveBeenCalledWith({ clientAccountId: "cA", kind: "requested" });
    expect(clientEmailGate).toHaveBeenCalledWith(expect.anything(), "requested");
    expect(brandForContext).toHaveBeenCalledWith({ clientAccountId: "cA", kind: "requested" });
    expect(sendEmailViaGmail).toHaveBeenCalledTimes(1);
    const opts = sendEmailViaGmail.mock.calls[0][0];
    expect(opts.to).toBe("owner@a-client.test");
    expect(opts.cc).toEqual(["office@a-client.test"]);
    expect(opts.subject).toBe("Acme Marketing needs a few accesses to start on your account");
  });

  it("email text contains the agency name and none of the banned strings", async () => {
    await teamEmailAccessLink("A", "cA");
    const opts = sendEmailViaGmail.mock.calls[0][0];
    const html = renderToStaticMarkup(opts.react);
    const text = `${opts.subject}\n${html}`;
    expect(text).toContain("Acme Marketing");
    expect(text).toContain("https://app.test/access/tok-cA");
    for (const banned of [/magnet/i, /magnetos/i, /reporting ceo/i, /reporting\.ceo/i, /info@team\.marketing/i, /grey portal/i]) {
      expect(text).not.toMatch(banned);
    }
  });

  it("email lists only the services this client is asked for", async () => {
    await teamEmailAccessLink("A", "cA");
    const text = renderToStaticMarkup(sendEmailViaGmail.mock.calls[0][0].react).replace(/<!-- -->/g, "");
    expect(text).toContain("your Google Business Profile, Search Console and website");
    expect(text).not.toContain("Google Analytics");
    expect(loadAccessItems).toHaveBeenCalledWith("A", "cA");

    sendEmailViaGmail.mockClear();
    loadAccessItems.mockResolvedValueOnce([
      view("GBP", "OFF", { kind: "email", email: "seo@acme.test", agencyLoginId: "g1" }),
      view("GA", "SKIPPED", { kind: "email", email: "seo@acme.test", agencyLoginId: "g1" }),
      view("ADS", "WAITING", { kind: "manager", managerCustomerId: "1234567890" }),
    ] as never);
    await teamEmailAccessLink("A", "cA");
    const only = renderToStaticMarkup(sendEmailViaGmail.mock.calls[0][0].react).replace(/<!-- -->/g, "");
    expect(only).toContain("your Google Ads.");
    for (const s of ["Business Profile", "Analytics", "Search Console", "website"]) expect(only).not.toContain(s);
  });

  it("no contact email → told to add one, sendEmail never runs", async () => {
    const r = await teamEmailAccessLink("A", "cNoMail");
    expect(r).toEqual({ ok: false, error: "Add a contact email for this client first" });
    expect(pickSender).not.toHaveBeenCalled();
    expect(sendEmailViaGmail).not.toHaveBeenCalled();
  });

  it("no sender for the agency → not sent, says email isn't set up", async () => {
    pickSender.mockResolvedValueOnce({ kind: "NONE", reason: "Agency sender not connected" } as never);
    const r = await teamEmailAccessLink("A", "cA");
    expect(r).toEqual({ ok: false, error: expect.stringMatching(/isn't set up/i) });
    expect(sendEmailViaGmail).not.toHaveBeenCalled();
  });
});
