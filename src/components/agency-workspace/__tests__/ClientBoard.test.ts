/**
 * @jest-environment node
 */
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";

jest.mock("next/link", () => ({
  __esModule: true,
  default: (p: { href: string; className?: string; children: React.ReactNode }) =>
    React.createElement("a", { href: p.href, className: p.className }, p.children),
}));

// The copy button imports a server action; the board test only renders markup.
jest.mock("@/actions/agency-workspace", () => ({ getReportLinkUrl: jest.fn() }));

import { ClientBoard } from "../ClientBoard";
import type { AgencyBoard, BoardRow, CellState } from "@/lib/agency-workspace/board";

const TODAY = new Date("2026-12-04T12:00:00Z");
const cells = (o: Partial<Record<keyof BoardRow["cells"], CellState>> = {}): BoardRow["cells"] => ({
  GOOGLE_GBP: "linked",
  GOOGLE_GSC: "linked",
  GOOGLE_GA: "linked",
  GOOGLE_ADS: "not_used",
  ...o,
});
const row = (id: string, over: Partial<BoardRow> = {}): BoardRow => ({
  reportReady: false,
  clientAccountId: id,
  businessName: `Client ${id}`,
  website: `${id}.com`,
  cells: cells(),
  setup: "full",
  searchClicks30d: 100,
  nextReport: null,
  access: { done: 0, offered: 0, state: "no_link" },
  ...over,
});
const board = (rows: BoardRow[], over: Partial<AgencyBoard> = {}): AgencyBoard => ({
  rows,
  counts: {
    full: rows.filter((r) => r.setup === "full").length,
    partial: rows.filter((r) => r.setup === "partial").length,
    none: rows.filter((r) => r.setup === "none").length,
  },
  needsYou: [],
  reportsDue7d: 0,
  ...over,
});
const render = (b: AgencyBoard, props: Record<string, unknown> = {}) =>
  renderToStaticMarkup(React.createElement(ClientBoard, { board: b, host: "portal", agencyId: "a1", today: TODAY, ...props } as never));

describe("ClientBoard", () => {
  it("shows Report ready next to a client whose draft waits", () => {
    const html = render(board([row("c1", { reportReady: true }), row("c2")]));
    expect(html.match(/Report ready/g)).toHaveLength(1);
    expect(html.indexOf("Report ready")).toBeLessThan(html.indexOf("Client c2"));
  });

  it("hides Add clients when the viewer can't add (a team MEMBER)", () => {
    expect(render(board([row("c1")]), { host: "team" })).toContain("/admin/agencies/a1/add-clients");
    expect(render(board([row("c1")]), { host: "team", canAdd: false })).not.toContain("add-clients");
    expect(render(board([]), { host: "team", canAdd: false })).not.toContain("add-clients");
  });

  it("shows a pill for each cell state", () => {
    const html = render(
      board([
        row("c1", { cells: cells({ GOOGLE_GBP: "linked", GOOGLE_GSC: "not_linked", GOOGLE_GA: "connect_login", GOOGLE_ADS: "pick_site" }), setup: "partial" }),
        row("c2"),
      ]),
    );
    for (const t of ["Linked", "Not linked", "Connect login", "Pick site", "Not used"]) expect(html).toContain(t);
  });

  it("counts Needs setup as rows whose setup is not full", () => {
    const html = render(board([row("c1"), row("c2", { setup: "partial" }), row("c3", { setup: "none" })]));
    expect(html).toContain("All 3");
    expect(html).toContain("Needs setup 2");
  });

  it("counts Report due as reports within 7 days", () => {
    const html = render(board([row("c1", { nextReport: "2026-12-08" }), row("c2", { nextReport: "2026-12-30" }), row("c3")]));
    expect(html).toContain("Report due 1");
  });

  it("filters rows by ?tab", () => {
    const b = board([row("c1"), row("c2", { setup: "none" })]);
    const html = render(b, { tab: "setup" });
    expect(html).toContain("Client c2");
    expect(html).not.toContain("Client c1");
    expect(html).toContain("tab=due");
  });

  it("uses the team link targets with host=team", () => {
    const html = render(board([row("c1")]), { host: "team" });
    expect(html).toContain("/admin/agencies/a1/add-clients");
    expect(html).toContain("/admin/agencies/a1/clients/c1");
    expect(html).not.toContain("/portal/");
  });

  it("uses the portal link targets with host=portal", () => {
    const html = render(board([row("c1")]));
    expect(html).toContain("/portal/add-clients");
    expect(html).toContain("/portal/clients/c1");
  });

  it("shows the empty state with Add clients when there are no rows", () => {
    const html = render(board([]));
    expect(html).toContain("No clients yet");
    expect(html).toContain("Add clients");
  });

  it("says Waiting for data when clicks are null, never 0", () => {
    const html = render(board([row("c1", { searchClicks30d: null })]));
    expect(html).toContain("Waiting for data");
  });

  it("lists Needs you items with their action", () => {
    const html = render(
      board([row("c1")], {
        needsYou: [{ clientAccountId: "c1", service: "GOOGLE_GSC", action: "pick_site", text: "Client c1: pick the Search Console site." }],
      }),
    );
    expect(html).toContain("Needs you");
    expect(html).toContain("pick the Search Console site");
  });

  it("team: unlinked cells and a missing report day are links that open the client on that field", () => {
    const html = render(
      board([row("c1", { cells: cells({ GOOGLE_GSC: "not_linked", GOOGLE_GA: "pick_site" }), setup: "partial" })]),
      { host: "team" },
    );
    expect(html).toContain('href="/admin/agencies/a1/clients/c1?focus=GOOGLE_GSC"');
    expect(html).toContain('href="/admin/agencies/a1/clients/c1?focus=GOOGLE_GA"');
    expect(html).toContain('href="/admin/agencies/a1/clients/c1?focus=report-day"');
    expect(html).toContain(">Link<");
    expect(html).not.toContain("focus=GOOGLE_GBP");
  });

  it("team: Needs you links open the client on the account; showSummary=false hides the cards", () => {
    const b = board([row("c1")], {
      needsYou: [{ clientAccountId: "c1", service: "GOOGLE_GA", action: "link", text: "Client c1: link Analytics." }],
    });
    expect(render(b, { host: "team" })).toContain("/admin/agencies/a1/clients/c1?focus=GOOGLE_GA");
    const hidden = render(b, { host: "team", showSummary: false });
    expect(hidden).not.toContain("Needs you");
    expect(hidden).toContain("Client c1");
  });

  it("portal: cells stay plain pills with no focus links", () => {
    const html = render(board([row("c1", { cells: cells({ GOOGLE_GSC: "not_linked" }), setup: "partial" })]));
    expect(html).toContain("Not linked");
    expect(html).not.toContain("focus=");
  });

  it("shows the Access column as done/offered linking to the client's Access panel", () => {
    const html = render(
      board([
        row("c1", { access: { done: 2, offered: 5, state: "partial" } }),
        row("c2"),
      ]),
      { host: "team" },
    );
    expect(html).toContain(">Access<");
    expect(html).toContain("2/5");
    expect(html).toContain('href="/admin/agencies/a1/clients/c1#access"');
    expect(html).toContain("No link");
  });

  it("portal: access Needs you items open the Access panel", () => {
    const html = render(
      board([row("c1")], {
        needsYou: [{ clientAccountId: "c1", service: "GOOGLE_GBP", anchor: "access", action: "link", text: "Accept the Business Profile invite for Client c1" }],
      }),
    );
    expect(html).toContain('href="/portal/clients/c1#access"');
  });
});
