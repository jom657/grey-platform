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
  it("shows All clear only when nothing needs attention and nothing is open", async () => {
    expect(await render()).toContain("All clear");
    (readHealth as jest.Mock).mockResolvedValue({ ...empty, openCount: 2 });
    expect(await render()).not.toContain("All clear");
    (readHealth as jest.Mock).mockResolvedValue({
      ...empty,
      openCount: 1,
      needsAttention: [
        {
          agencyId: "a1",
          agencyName: "Alpha",
          kind: "LOGIN_BROKEN",
          more: 2,
          items: [{ id: "i1", message: "Google login broken", clientName: "Acme", since: new Date("2026-12-03T00:00:00Z"), fixHref: "/x" }],
        },
      ],
    });
    const html = await render();
    expect(html).not.toContain("All clear");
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
    expect(html).not.toContain("All clear");
  });

  it("turns away CLIENT users", async () => {
    user.mockResolvedValue({ role: "CLIENT" });
    await expect(render()).rejects.toThrow("REDIRECT:/");
  });
});
