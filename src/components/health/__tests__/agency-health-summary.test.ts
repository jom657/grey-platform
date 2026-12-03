/**
 * @jest-environment node
 */
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";

jest.mock("next/link", () => ({
  __esModule: true,
  default: (p: { href: string; children: React.ReactNode }) => React.createElement("a", { href: p.href }, p.children),
}));

import { AgencyHealthSummary } from "../AgencyHealthSummary";

const row = { id: "a1", name: "Alpha", clients: 3, logins: 1, analytics: 0, automations: 0, clientEmail: "OFF" as const, clientEmailReason: null, noticeEndsAt: null, setUp: true };
const health = (over: Record<string, unknown> = {}) => ({ needsAttention: [], agencies: [row], openCount: 0, ...over });
const render = (h: ReturnType<typeof health>) => renderToStaticMarkup(React.createElement(AgencyHealthSummary, { health: h as never }));

describe("AgencyHealthSummary", () => {
  it("shows the agency's problems and its health row", () => {
    const html = render(
      health({
        openCount: 1,
        needsAttention: [{ agencyId: "a1", agencyName: "Alpha", kind: "LOGIN_BROKEN", more: 0, items: [{ id: "i1", message: "Google login broken", clientName: "Acme", since: new Date("2026-12-03T00:00:00Z"), fixHref: "/fix" }] }],
      }),
    );
    expect(html).toContain("Google login broken");
    expect(html).toContain("/fix");
    expect(html).toContain("Clients");
    expect(html).not.toContain("All clear");
  });
  it("says all clear only with nothing open", () => {
    expect(render(health({ agencies: [{ ...row, logins: 0 }] }))).toContain("All clear");
    expect(render(health({ openCount: 2 }))).not.toContain("All clear");
  });
  it("shows a not-set-up state for an agency with no clients, not a green OK", () => {
    const html = render(health({ agencies: [{ ...row, clients: 0, setUp: false }] }));
    expect(html).toContain("Not set up");
  });
});
