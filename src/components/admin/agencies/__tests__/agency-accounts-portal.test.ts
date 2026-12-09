/**
 * @jest-environment node
 */
// Task 11: the agency's own Connected accounts tab is the team's card in portal mode. No jsdom here
// (and testMatch only picks up .ts), so markup is checked with renderToStaticMarkup and the controls
// each host gets through the exported pure helpers.
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";

jest.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: jest.fn(), push: jest.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));
jest.mock("sonner", () => ({ toast: Object.assign(jest.fn(), { success: jest.fn(), error: jest.fn() }) }));
jest.mock("@/actions/agencies", () => ({}));
jest.mock("@/actions/agency-workspace", () => ({ startReportingLogin: jest.fn() }));
jest.mock("@/actions/portal-agency-settings", () => ({ updatePortalAgencySettings: jest.fn() }));
jest.mock("@/actions/portal-agency-accounts", () => ({}));

import { AgencyAccounts, accountRowsFor, rowControls, type AccountsAgency } from "../AgencyDetail";

const GREY = "info@team.marketing";

const portalAgency = (over: Partial<AccountsAgency> = {}): AccountsAgency => ({
  id: "agB",
  connections: [],
  onPlatform: ["GOOGLE_GMAIL"],
  whatsappMode: null,
  ...over,
});

const render = (props: Record<string, unknown>) =>
  renderToStaticMarkup(React.createElement(AgencyAccounts, props as never));

beforeAll(() => {
  process.env.PLATFORM_GOOGLE_EMAIL = GREY;
});

describe("portal mode", () => {
  it("a grey Gmail row reads Managed by your account manager and nothing shows the grey address", () => {
    const html = render({ host: "portal", agency: portalAgency(), reportingLogins: [], canConnectReporting: true });
    expect(html).toContain("Managed by your account manager");
    expect(html).not.toContain(GREY);
    expect(html).not.toContain("Platform account");
    expect(html).not.toContain("platform Google account");
  });

  it("shows no sign-in link control, no LSA portal session, and no raw errors", () => {
    const html = render({
      host: "portal",
      agency: portalAgency({
        connections: [
          { service: "GOOGLE_GBP", label: "Owner login", status: "BROKEN", reconnectNeeded: false, webhookUrl: null, lastError: "invalid_grant: raw" },
        ],
      }),
      reportingLogins: [],
      canConnectReporting: true,
    });
    expect(html).not.toContain("Get sign-in link");
    expect(html).not.toContain("LSA portal session");
    expect(html).not.toContain("invalid_grant");
    expect(html).toContain("Reconnect");
    expect(rowControls("portal")).toEqual({ signInLink: false, whatsappModeToggle: false, rawError: false, leadErrors: false });
    expect(accountRowsFor("portal").map((r) => r.service)).not.toContain("LSA_PORTAL");
  });

  it("WhatsApp mode is shown read-only (no toggle)", () => {
    const html = render({
      host: "portal",
      agency: portalAgency({
        connections: [{ service: "WHATSAPP", label: "+1 555", status: "CONNECTED", reconnectNeeded: false, webhookUrl: null }],
        whatsappMode: "READ_ONLY",
      }),
      reportingLogins: [],
      canConnectReporting: true,
    });
    expect(html).toContain("Read only");
    expect(html).not.toContain("Let the team run it");
  });

  it("call leads that need a look show read-only, with a plain status and never error text", () => {
    const html = render({
      host: "portal",
      agency: portalAgency({
        leadProblems: [
          { id: "l1", status: "FAILED", error: "Whapi 401: token", callStartedAt: "2026-12-01T10:00:00Z", clientAccount: { businessName: "Acme Plumbing" } },
        ],
      }),
      reportingLogins: [],
      canConnectReporting: true,
    });
    expect(html).toContain("Call leads that need a look");
    expect(html).toContain("Acme Plumbing");
    expect(html).toContain("Couldn&#x27;t be sent");
    expect(html).not.toContain("Whapi 401");
    // View only: the leads card has no controls.
    expect(html.slice(0, html.indexOf('id="connected-accounts"'))).not.toContain("<button");
  });

  it("the focused row is marked", () => {
    const html = render({ host: "portal", agency: portalAgency(), reportingLogins: [], canConnectReporting: true, focus: "CALLRAIL" });
    expect(html).toMatch(/id="account-CALLRAIL"[^>]*data-focused="true"/);
    expect(html).not.toMatch(/id="account-GOOGLE_GBP"[^>]*data-focused="true"/);
  });
});

describe("team mode is unchanged", () => {
  it("keeps every row and every team control", () => {
    expect(accountRowsFor("team").map((r) => r.title)).toEqual([
      "Google Business Profile login",
      "Google Ads manager account",
      "Gmail",
      "Google Drive",
      "Meta (Facebook and Instagram)",
      "LSA portal session",
      "WhatsApp number",
      "CallRail",
    ]);
    expect(rowControls("team")).toEqual({ signInLink: true, whatsappModeToggle: true, rawError: true, leadErrors: true });
    const html = render({
      agency: {
        ...portalAgency({
          connections: [{ service: "WHATSAPP", label: "+1 555", status: "CONNECTED", reconnectNeeded: false, webhookUrl: null }],
          whatsappMode: "FULL",
        }),
        openLinks: [],
        leadProblems: [],
      },
      reportingLogins: [],
      canConnectReporting: true,
    });
    expect(html).toContain("Platform account");
    expect(html).toContain("LSA portal session");
    expect(html).toContain("Make read only");
  });
});
