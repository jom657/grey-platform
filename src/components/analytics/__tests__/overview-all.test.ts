/**
 * @jest-environment node
 */
// All-clients overview: the six KPI cards, and the clients table.
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { kpiCards } from "@/components/analytics/overview/kpi-cards";
import { KpiRow, OverviewAllClients } from "@/components/analytics/overview/OverviewAllClients";
import { NO_LINKS, type ClientRow, type OverviewKpis } from "@/lib/analytics/types";

const n = (current: number, prior = 0) => ({ current, prior, deltaPct: null });
const KPIS: OverviewKpis = {
  spend: { ...n(1840, 1500), fb: 840, google: 1000, lsa: 0 },
  leads: { ...n(47, 36), ghlForms: 40, lsa: 7 },
  calls: { ...n(0), available: false },
  sessions: n(5200, 4800),
  gscClicks: n(1284, 1100),
  gscImpressions: n(40200, 38000),
  gbpActions: { ...n(310, 280), hasData: true },
  leadsByDay: [],
};
const SPARKS = { gbpActions: [], spend: [], leads: [], calls: [], sessions: [], gscClicks: [], gscImpressions: [] };

it("six cards in the agreed order", () => {
  expect(kpiCards(KPIS, SPARKS, "all").map((c) => c.label)).toEqual([
    "Search clicks",
    "Impressions",
    "Profile actions",
    "Website sessions",
    "Leads",
    "Ad spend",
  ]);
});

it("cost per lead in one-client mode, ad spend when there are no leads", () => {
  const last = kpiCards(KPIS, SPARKS, "one").at(-1)!;
  expect(last.label).toBe("Cost per lead");
  expect(last.value).toBe("$39.15");
  expect(last.invert).toBe(true);
  const none = kpiCards({ ...KPIS, leads: { ...n(0), ghlForms: 0, lsa: 0 } }, SPARKS, "one").at(-1)!;
  expect(none.label).toBe("Ad spend");
});

it("profile actions without data show a dash", () => {
  const card = kpiCards({ ...KPIS, gbpActions: { ...n(0), hasData: false } }, SPARKS, "all")[2];
  expect(card.value).toBe("—");
  expect(card.current).toBeNull();
});

it("one client: unconnected sources show a dash, not 0", () => {
  const cards = kpiCards(KPIS, SPARKS, "one", { ...NO_LINKS, gsc: true });
  const byKey = Object.fromEntries(cards.map((c) => [c.key, c]));
  expect(byKey.gscClicks.value).toBe("1.28k");
  expect(byKey.sessions.value).toBe("—");
  expect(byKey.sessions.current).toBeNull();
  expect(byKey.leads.value).toBe("—");
  expect(cards.at(-1)!.label).toBe("Ad spend");
  expect(cards.at(-1)!.value).toBe("—");
});

const row = (clientId: string, businessName: string, gscClicks: number, leads: number): ClientRow => ({
  clientId,
  businessName,
  clientName: null,
  projectId: null,
  projectName: null,
  spend: 0,
  leads,
  sessions: 100,
  gscClicks,
});

function render() {
  return renderToStaticMarkup(
    React.createElement(OverviewAllClients, {
      kpis: KPIS,
      clients: [row("a", "Alpha Plumbing", 20, 3), row("b", "Bravo Roofing", 900, 0), row("c", "Cedar Dental", 300, 5)],
      detailed: null,
      windowLabel: "Last 30 days",
      onOpenClient: () => {},
    })
  );
}

it("clients table sorts by clicks and shows dashes for no leads", () => {
  const html = render();
  const table = html.slice(html.indexOf("<table"));
  expect(table.indexOf("Bravo Roofing")).toBeLessThan(table.indexOf("Cedar Dental"));
  expect(table.indexOf("Cedar Dental")).toBeLessThan(table.indexOf("Alpha Plumbing"));
  expect(table).toContain("—");
});

it("never says Magnet", () => {
  expect(render()).not.toMatch(/magnet/i);
});

it("a dash says why: not connected, or no profile data", () => {
  const cards = kpiCards(KPIS, SPARKS, "one", { ...NO_LINKS, gsc: true });
  const byKey = Object.fromEntries(cards.map((c) => [c.key, c]));
  expect(byKey.sessions.context).toBe("Not connected");
  expect(byKey.gscClicks.context).toBeUndefined();
  const gbp = kpiCards({ ...KPIS, gbpActions: { ...n(0), hasData: false } }, SPARKS, "all")[2];
  expect(gbp.context).toBe("No Business Profile data");
});

it("the KPI row prints the reason under a dash", () => {
  const html = renderToStaticMarkup(
    React.createElement(KpiRow, { cards: kpiCards(KPIS, SPARKS, "one", { ...NO_LINKS, gsc: true }) })
  );
  expect(html).toContain("Not connected");
});

it("a long client name is capped so it can't widen the table", () => {
  const long = "Very Long Business Name ".repeat(10);
  const html = renderToStaticMarkup(
    React.createElement(OverviewAllClients, {
      kpis: KPIS,
      clients: [row("x", long, 5, 1)],
      detailed: null,
      windowLabel: "Last 30 days",
      onOpenClient: () => {},
    })
  );
  expect(html).toMatch(/class="[^"]*max-w-\[260px\][^"]*truncate[^"]*" title="Very Long/);
  expect(html).toMatch(/<div class="overflow-x-auto"><table/);
});
