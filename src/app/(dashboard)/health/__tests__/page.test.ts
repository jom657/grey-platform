/**
 * @jest-environment node
 */
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";

const redirectMock = jest.fn((to: string) => {
  throw new Error(`REDIRECT:${to}`);
});
jest.mock("next/navigation", () => ({ redirect: (to: string) => redirectMock(to) }));
jest.mock("next/link", () => ({
  __esModule: true,
  default: (p: { href: string; children: React.ReactNode }) => React.createElement("a", { href: p.href }, p.children),
}));
jest.mock("@/lib/auth", () => ({ auth: jest.fn() }));
jest.mock("@/lib/agencies/scope", () => ({ getAgencyScope: jest.fn(async () => null) }));
jest.mock("@/lib/platform-health/reconcile", () => ({ ensureFreshIssues: jest.fn(async () => {}) }));
jest.mock("@/lib/platform-health/read", () => ({ readHealth: jest.fn() }));
jest.mock("@/lib/platform-health/onboarding", () => ({ onboardingSummary: jest.fn(async () => []) }));
jest.mock("@/lib/platform-health/agency-steps", () => ({ agencySetupSteps: jest.fn(async () => new Map()) }));
jest.mock("@/actions/health-setup", () => ({ loadSetupDetails: jest.fn() }));
jest.mock("@/lib/prisma", () => ({ __esModule: true, default: { user: { findUnique: jest.fn() } } }));

import { auth } from "@/lib/auth";
import prisma from "@/lib/prisma";
import { ensureFreshIssues } from "@/lib/platform-health/reconcile";
import { readHealth } from "@/lib/platform-health/read";
import { onboardingSummary } from "@/lib/platform-health/onboarding";
import HealthPage from "../page";

const user = (prisma as unknown as { user: { findUnique: jest.Mock } }).user.findUnique;
const empty = { needsAttention: [] as unknown[], agencies: [] as unknown[], openCount: 0 };

async function render() {
  return renderToStaticMarkup(await HealthPage());
}

beforeEach(() => {
  jest.clearAllMocks();
  (auth as jest.Mock).mockResolvedValue({ user: { id: "u1" } });
  user.mockResolvedValue({ role: "ADMIN" });
  (readHealth as jest.Mock).mockResolvedValue(empty);
});

describe("/health page", () => {
  it("says nothing is broken only when nothing is open", async () => {
    expect(await render()).toContain("Nothing is broken");
    (readHealth as jest.Mock).mockResolvedValue({ ...empty, openCount: 2 });
    expect(await render()).not.toContain("Nothing is broken");
    (readHealth as jest.Mock).mockResolvedValue({
      ...empty,
      openCount: 1,
      needsAttention: [
        {
          agencyId: "a1",
          agencyName: "Alpha",
          kind: "LOGIN_BROKEN",
          more: 2,
          items: [{ id: "i1", subjectKey: "login:AgencyConnection:ac1", message: "Google login broken", clientName: "Acme", since: new Date("2026-12-03T00:00:00Z"), fixHref: "/x" }],
        },
      ],
    });
    const html = await render();
    expect(html).not.toContain("Nothing is broken");
    expect(html).toContain("Google login broken");
    expect(html).toContain("since 3 Dec");
    expect(html).toContain("and 2 more");
  });

  it("calls ensureFreshIssues before readHealth, under the Platform health title", async () => {
    const order: string[] = [];
    (ensureFreshIssues as jest.Mock).mockImplementation(async () => void order.push("ensure"));
    (readHealth as jest.Mock).mockImplementation(async () => (order.push("read"), empty));
    const html = await render();
    expect(order).toEqual(["ensure", "read"]);
    expect(html).toContain("Platform health");
    expect(onboardingSummary).toHaveBeenCalledWith({ agencyId: null });
  });

  it("renders a not-set-up agency, never OK", async () => {
    (readHealth as jest.Mock).mockResolvedValue({
      ...empty,
      openCount: 0,
      needsAttention: [],
      agencies: [{ id: "a2", name: "Beta", clients: 0, logins: 0, analytics: 0, automations: 0, clientEmail: "OFF", noticeEndsAt: null, setUp: false }],
    });
    const html = await render();
    expect(html).toContain("Not set up");
    expect(html).toContain("agency with no clients yet");
    expect(html).not.toContain("Nothing is broken. Logins");
  });

  it("puts Broken first with what to do and a labeled button, then Setup to finish with next steps", async () => {
    (onboardingSummary as jest.Mock).mockResolvedValue([
      { agencyId: "a1", agencyName: "Alpha", complete: 0, total: 3, ok: { GOOGLE_GBP: 3, GOOGLE_GSC: 0, GOOGLE_GA: 3, WEBSITE: 3, DRIVE: 3 } },
    ]);
    (readHealth as jest.Mock).mockResolvedValue({
      openCount: 2,
      agencies: [
        { id: "a1", name: "Alpha", clients: 3, logins: 1, analytics: 0, automations: 1, clientEmail: "OFF", clientEmailReason: "Agency has no reply-to address for client email", noticeEndsAt: null, setUp: true },
      ],
      needsAttention: [
        { agencyId: "a1", agencyName: "Alpha", kind: "LOGIN_BROKEN", more: 0, items: [{ id: "i1", subjectKey: "login:AgencyConnection:ac1", message: "Google login broken", clientName: null, since: new Date("2026-12-03T00:00:00Z"), fixHref: "/admin/agencies/a1" }] },
        { agencyId: "a1", agencyName: "Alpha", kind: "AUTOMATION_FAILED", more: 0, items: [{ id: "i2", subjectKey: "run:c1:x", message: "Blog posts failed", clientName: null, since: new Date("2026-12-03T00:00:00Z"), fixHref: "/automations/blog" }] },
      ],
    });
    const all = renderToStaticMarkup(await HealthPage());
    expect(all.indexOf("Broken")).toBeLessThan(all.indexOf("Setup to finish"));
    expect(all).toContain("What to do: ");
    expect(all).toContain('href="/admin/agencies/a1?view=accounts#connected-accounts"');
    expect(all).toContain(">Reconnect<");
    expect(all).toContain(">Open run<");
    expect(all).toContain("Add a client reply-to email");
    expect(all).toContain("All 3 clients need Search Console");
    expect(all).toContain(">2</span> broken");
    expect(all).not.toContain("Client email is off");
    const runs = renderToStaticMarkup(await HealthPage({ searchParams: Promise.resolve({ kind: "automations" }) }));
    expect(runs).not.toContain("Google login broken");
    expect(runs).toContain("Blog posts failed");
  });

  it("turns away CLIENT users", async () => {
    user.mockResolvedValue({ role: "CLIENT" });
    await expect(render()).rejects.toThrow("REDIRECT:/");
  });
});
