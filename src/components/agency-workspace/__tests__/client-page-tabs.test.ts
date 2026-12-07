/**
 * @jest-environment node
 */
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";

const teamAction = jest.fn();
const portalAction = jest.fn();
jest.mock("@/actions/client-report-day", () => ({ setTeamClientReportDay: (...a: unknown[]) => teamAction(...a), setPortalClientReportDay: (...a: unknown[]) => portalAction(...a) }));
jest.mock("@/actions/agency-workspace", () => ({ getReportLinkUrl: jest.fn(), rotateReportLink: jest.fn(), revokeReportLink: jest.fn() }));
jest.mock("sonner", () => ({ toast: { success: jest.fn(), error: jest.fn() } }));
jest.mock("next/navigation", () => ({ useRouter: () => ({ refresh: jest.fn(), push: jest.fn() }) }));

import { ClientPageTabs, clientTabHref } from "../ClientPageTabs";
import { SetupChecklist } from "../SetupChecklist";
import { ReportLinkPanel } from "../ReportLinkPanel";
import { saveReportDay } from "../ReportDayCard";
import { ordinal } from "@/lib/clients/report-day";
import type { SetupStep } from "@/lib/agency-workspace/client-setup";

const text = (h: string) => h.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ");

it("clientTabHref keeps defined params and writes tab last", () => {
  expect(clientTabHref("/portal/clients/c1", "results", { workMonth: "2026-11", window: "7d", period: undefined })).toBe(
    "/portal/clients/c1?workMonth=2026-11&window=7d&tab=results",
  );
  expect(clientTabHref("/x", "setup", { a: "b c" })).toBe("/x?a=b+c&tab=setup");
});

it("tabs: 3 links, one current, badges", () => {
  const html = renderToStaticMarkup(
    React.createElement(ClientPageTabs, {
      tabs: [
        { key: "this-month", label: "This month", badge: "5 done" },
        { key: "results", label: "Results" },
        { key: "setup", label: "Setup", badge: "2 to do" },
      ],
      active: "results",
      hrefFor: (t) => `/p?tab=${t}`,
    }),
  );
  expect(html.match(/<a /g)).toHaveLength(3);
  expect(html.match(/aria-current="page"/g)).toHaveLength(1);
  expect(html).toContain("5 done");
  expect(html).toContain("2 to do");
});

const steps = (done: boolean[]): SetupStep[] =>
  done.map((d, i) => ({ key: (["accounts", "report-day", "report-link", "goal", "onboarding"] as const)[i], label: `Step ${i}`, done: d }));

it("checklist: partial and complete", () => {
  const h = renderToStaticMarkup(React.createElement(SetupChecklist, { steps: steps([true, true, true, false, false]), setupHref: "/s" }));
  expect(text(h)).toContain("Setup 3 of 5");
  expect(h.match(/href="\/s"/g)).toHaveLength(2);
  const c = renderToStaticMarkup(React.createElement(SetupChecklist, { steps: steps([true, true, true, true, true]), setupHref: "/s" }));
  expect(text(c)).toContain("Setup complete");
  expect(c).toContain('href="/s"');
});

const link = (id: string, o: Partial<{ revokedAt: string | null; expired: boolean; expiresAt: string | null }> = {}) => ({
  id,
  createdAt: "2026-11-01T00:00:00Z",
  expiresAt: null,
  revokedAt: null,
  expired: false,
  ...o,
});
const panel = (links: ReturnType<typeof link>[]) => renderToStaticMarkup(React.createElement(ReportLinkPanel, { clientAccountId: "c1", current: null, links, readOnly: false }));

it("link panel folds old links into details", () => {
  const h = panel([link("a"), link("b"), link("c", { revokedAt: "2026-11-02T00:00:00Z" }), link("d", { expired: true, expiresAt: "2026-11-03T00:00:00Z" }), link("e", { expiresAt: "2026-12-30T00:00:00Z" })]);
  expect(h).toContain("<details");
  expect(text(h)).toContain("Make report link");
  const [before, inside] = h.split("<details");
  expect(before).not.toContain("Turned off");
  expect(inside).toContain("Turned off");
  expect(inside).toContain("Expired");
  expect(inside).toContain("Works until");
  expect(panel([])).not.toContain("<details");
});

it("link panel shows the current link with copy, open and new link", () => {
  const h = renderToStaticMarkup(
    React.createElement(ReportLinkPanel, { clientAccountId: "c1", current: { id: "a", url: "https://x/r/tok" }, links: [link("a")], readOnly: false }),
  );
  expect(h).toContain('value="https://x/r/tok"');
  expect(h).toContain('rel="noopener noreferrer"');
  expect(text(h)).toContain("New link");
  expect(text(h)).toContain("Turn off");
  expect(h).not.toContain("<details");
});

it("link panel finds the current row by id, not by its creation time", () => {
  // Two live rows made at the same moment: only the current one (by id) is left out of the old links.
  const h = renderToStaticMarkup(
    React.createElement(ReportLinkPanel, { clientAccountId: "c1", current: { id: "b", url: "https://x/r/tok" }, links: [link("a"), link("b")], readOnly: false }),
  );
  expect(h).toContain("<details");
  expect(h.split("<details")[1].match(/Created/g)).toHaveLength(1);
  expect(h).not.toMatch(/<button[^>]*\sdisabled=""[^>]*>Turn off/);
});

it("report day save picks the action by scope", async () => {
  teamAction.mockResolvedValue({ ok: true, reportDay: 5 });
  portalAction.mockResolvedValue({ ok: true, reportDay: 6 });
  await saveReportDay("team", "ag1", "c1", "5");
  expect(teamAction).toHaveBeenCalledWith("ag1", "c1", "5");
  expect(portalAction).not.toHaveBeenCalled();
  await saveReportDay("portal", "ag1", "c1", "6");
  expect(portalAction).toHaveBeenCalledWith("c1", "6");
});

it("ordinal", () => {
  expect([1, 2, 3, 4, 11, 12, 13, 21, 22, 31].map(ordinal)).toEqual(["1st", "2nd", "3rd", "4th", "11th", "12th", "13th", "21st", "22nd", "31st"]);
});
