/**
 * @jest-environment node
 */
// All-clients overview: the six KPI cards, the board cards (lists, AI, campaigns) and the clients table.
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { kpiCards } from "@/components/analytics/overview/kpi-cards";
import { ImprovingCard, NeedsAttentionCard } from "@/components/analytics/overview/ClientListsCards";
import { AiTrafficCard } from "@/components/analytics/overview/AiTrafficCard";
import { CampaignsCard } from "@/components/analytics/overview/CampaignsCard";
import { ClientsBoardTable, sortBoardClients } from "@/components/analytics/overview/ClientsBoardTable";
import {
  ATTENTION_TRACKING_LABEL,
  type BoardCampaign,
  type BoardChannel,
  type BoardClient,
  type OverviewBoard,
} from "@/lib/analytics/overview-board";
import { KpiRow, OverviewAllClients } from "@/components/analytics/overview/OverviewAllClients";
import { NO_LINKS, type OverviewKpis } from "@/lib/analytics/types";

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

const COVERED = { leads: true, spend: true, gscClicks: true, sessions: true, aiVisits: true };
const BOARD = { aiVisits: { current: 12, prior: 8 }, kpiCovered: COVERED };

it("all clients: cards in the agreed order", () => {
  expect(kpiCards(KPIS, SPARKS, "all", null, BOARD).map((c) => c.label)).toEqual([
    "Leads",
    "Cost per lead",
    "Ad spend",
    "Search clicks",
    "Website sessions",
    "AI visits",
  ]);
});

it("uncovered KPI has no change", () => {
  const cards = kpiCards(KPIS, SPARKS, "all", null, { ...BOARD, kpiCovered: { ...COVERED, leads: false } });
  expect(cards[0].prior).toBeNull();
  expect(cards[3].prior).toBe(1100);
});

it("no board yet: no change anywhere and AI visits reads a dash", () => {
  const cards = kpiCards(KPIS, SPARKS, "all");
  expect(cards.every((c) => c.prior === null)).toBe(true);
  expect(cards.at(-1)!.value).toBe("—");
});

it("cost per lead reads a dash without leads or spend", () => {
  const none = kpiCards({ ...KPIS, leads: { ...n(0), ghlForms: 0, lsa: 0 } }, SPARKS, "all", null, BOARD)[1];
  expect(none.value).toBe("—");
  expect(none.invert).toBe(true);
});

it("lists render their empty copy", () => {
  const imp = renderToStaticMarkup(React.createElement(ImprovingCard, { items: [], onOpenClient: () => {} }));
  const att = renderToStaticMarkup(React.createElement(NeedsAttentionCard, { items: [], onOpenClient: () => {} }));
  expect(imp).toContain("No client is clearly improving this period.");
  expect(att).toContain("Nothing needs attention.");
});

it("needs attention shows the tracking label and the driver", () => {
  const items = [
    { clientId: "a", businessName: "Summit Roofing", score: null, label: ATTENTION_TRACKING_LABEL, driver: null },
    { clientId: "b", businessName: "Bay Dental", score: 31, label: null, driver: { group: "traffic" as const, value: -34 } },
  ];
  const out = renderToStaticMarkup(React.createElement(NeedsAttentionCard, { items, onOpenClient: () => {} }));
  expect(out).toContain(ATTENTION_TRACKING_LABEL);
  expect(out).toContain("Traffic \u221234");
  expect(out).not.toContain("Traffic -34");
  expect(out).toContain("<button");
});

it("AI card footnote counts clients without Google Analytics", () => {
  const ai = { current: 10, prior: 5, bySource: [{ source: "ChatGPT", sessions: 10 }], byClient: [{ clientId: "a", businessName: "Summit", sessions: 10 }], clientsWithoutGa: 3, covered: true };
  const html = (x: typeof ai) => renderToStaticMarkup(React.createElement(AiTrafficCard, { ai: x, windowLabel: "Last 30 days", onOpenClient: () => {} }));
  expect(html(ai)).toContain("3 clients have no Google Analytics linked");
  expect(html({ ...ai, clientsWithoutGa: 1 })).toContain("1 client has no Google Analytics linked");
  expect(html({ ...ai, clientsWithoutGa: 0 })).not.toContain("Google Analytics linked");
  expect(html({ ...ai, current: 0, prior: 0, bySource: [], byClient: [] })).toContain("No visits from AI assistants this period.");
});

it("AI card hides the sources list when there are no AI sources this period", () => {
  const ai = { current: 0, prior: 6, bySource: [], byClient: [], clientsWithoutGa: 0, covered: true };
  const out = renderToStaticMarkup(React.createElement(AiTrafficCard, { ai, windowLabel: "Last 30 days", onOpenClient: () => {} }));
  expect(out).not.toContain("No data in this period.");
  expect(out).not.toContain("No visits from AI assistants this period.");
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
  const card = kpiCards({ ...KPIS, gbpActions: { ...n(0), hasData: false } }, SPARKS, "one")[2];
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

const client = (clientId: string, businessName: string, over: Partial<BoardClient> = {}): BoardClient => ({
  clientId,
  businessName,
  trend: { kind: "rated", score: 50, tier: "stable", driver: { group: "traffic", value: 4 } },
  leads: 0,
  leadsPrior: 0,
  spend: 0,
  cpl: null,
  gscClicks: 0,
  gscClicksPrior: 0,
  ...over,
});

const CLIENTS: BoardClient[] = [
  client("a", "Alpha Plumbing", { leads: 3, leadsPrior: 2, gscClicks: 20, gscClicksPrior: 10 }),
  client("b", "Bravo Roofing", { leads: 0, leadsPrior: null, gscClicks: 900, gscClicksPrior: null, trend: { kind: "new" } }),
  client("c", "Cedar Dental", { leads: 9, leadsPrior: 6, spend: 450, cpl: 50, trend: { kind: "rated", score: 71, tier: "growing", driver: { group: "leads", value: -12 } } }),
  client("d", "Delta HVAC", { leads: 1, leadsPrior: 1, spend: 300, trend: { kind: "tracking" } }),
];

const tableHtml = (clients: BoardClient[] = CLIENTS) =>
  renderToStaticMarkup(React.createElement(ClientsBoardTable, { clients, windowLabel: "Last 30 days", onOpenClient: () => {} }));

it("clients table sorts by leads and shows New for unrated", () => {
  const html = tableHtml();
  const body = html.slice(html.indexOf("<tbody"));
  const at = (name: string) => body.indexOf(name);
  expect(at("Cedar Dental")).toBeLessThan(at("Alpha Plumbing"));
  expect(at("Alpha Plumbing")).toBeLessThan(at("Delta HVAC"));
  expect(at("Delta HVAC")).toBeLessThan(at("Bravo Roofing"));
  expect(body).toContain('title="Not enough history yet"');
  expect(body).toMatch(/>New</);
  expect(body).toContain("Check tracking");
  expect(body).toContain("Growing");
  expect(body).toContain("Leads \u221212");
  for (const h of ["Client", "Trend", "Driver", "Leads", "Cost per lead", "Ad spend", "Search clicks"]) expect(html).toContain(`>${h}`);
  // Bravo: zero leads and no prior read as dashes.
  const bravo = body.slice(at("Bravo Roofing"));
  expect(bravo).toContain("—");
  expect(bravo).toContain("No earlier data yet");
  // Every row opens the client from the keyboard too.
  expect(body.match(/role="button"/g)).toHaveLength(4);
});

it("sorting by trend puts new and tracking rows last, either direction", () => {
  const ids = (dir: "asc" | "desc") => sortBoardClients(CLIENTS, "trend", dir).map((c) => c.clientId);
  expect(ids("desc")).toEqual(["c", "a", "d", "b"]);
  expect(ids("asc")).toEqual(["a", "c", "d", "b"]);
  expect(sortBoardClients(CLIENTS, "cpl", "desc").at(-1)!.cpl).toBeNull();
});

it("a long client name is capped so it can't widen the table", () => {
  const long = "Very Long Business Name ".repeat(10);
  const html = tableHtml([client("x", long, { leads: 1 })]);
  expect(html).toMatch(/class="[^"]*max-w-\[260px\][^"]*truncate[^"]*" title="Very Long/);
  expect(html).toMatch(/<div class="overflow-x-auto"><table/);
});

const campaign = (i: number, over: Partial<BoardCampaign> = {}): BoardCampaign => ({
  key: `google-ads:s1:${i}`,
  clientId: `c${i}`,
  businessName: `Client ${i}`,
  channel: "google-ads",
  name: `Campaign ${i}`,
  spend: 1000 - i * 10,
  results: 10,
  spendPrior: 900,
  resultsPrior: 10,
  cpr: (1000 - i * 10) / 10,
  cprPrior: 90,
  flag: null,
  ...over,
});
const CHANNELS: BoardChannel[] = [
  { channel: "google-ads", spend: 5000, spendPrior: 4000, results: 50, resultsPrior: 40, covered: true, cpr: 100, cprPrior: 100 },
  { channel: "lsa", spend: 600, spendPrior: 0, results: 12, resultsPrior: 0, covered: false, cpr: 50, cprPrior: null },
];

it("campaigns card shows 10 rows, flags first, and Unnamed campaign", () => {
  const campaigns = [
    ...Array.from({ length: 10 }, (_, i) => campaign(i)),
    campaign(10, { name: null, spend: 150, results: 0, cpr: null, flag: "no-results", channel: "facebook-ads" }),
    campaign(11, { spend: 120, flag: "cpr-up" }),
  ];
  const html = renderToStaticMarkup(React.createElement(CampaignsCard, { channels: CHANNELS, campaigns, onOpenCampaign: () => {} }));
  const body = html.slice(html.indexOf("<tbody"));
  expect(body.match(/<tr/g)).toHaveLength(10);
  expect(body).toContain("Unnamed campaign");
  expect(body.indexOf("Spending, no results")).toBeLessThan(body.indexOf("Cost per result up"));
  expect(body.indexOf("Cost per result up")).toBeLessThan(body.indexOf("Campaign 0"));
  expect(body).toContain("Facebook Ads");
  expect(html).toContain("Show all");
  // Channel lines: only the channels present; an uncovered channel shows no change.
  const lines = html.slice(0, html.indexOf("<table"));
  expect(lines).toContain("Google Ads");
  expect(lines).toContain("Local Services Ads");
  expect(lines).not.toContain("Facebook Ads");
  expect(lines).toContain("No earlier data yet");
  for (const h of ["Campaign", "Client", "Channel", "Spend", "Results", "Cost per result", "Change"]) expect(html).toContain(`>${h}<`);
});

it("campaigns card hides Show all with 10 or fewer", () => {
  const html = renderToStaticMarkup(
    React.createElement(CampaignsCard, { channels: CHANNELS, campaigns: [campaign(1)], onOpenCampaign: () => {} })
  );
  expect(html).not.toContain("Show all");
});

const EMPTY_BOARD: OverviewBoard = {
  clients: [],
  improving: [],
  attention: [],
  campaigns: [],
  channels: [],
  aiTraffic: { current: 0, prior: 0, bySource: [], byClient: [], clientsWithoutGa: 0, covered: true },
  kpiCovered: { leads: true, spend: true, gscClicks: true, sessions: true, aiVisits: true },
};
const FULL_BOARD: OverviewBoard = {
  ...EMPTY_BOARD,
  clients: CLIENTS,
  improving: [{ clientId: "c", businessName: "Cedar Dental", score: 71, label: null, driver: { group: "leads", value: 12 } }],
  attention: [{ clientId: "d", businessName: "Delta HVAC", score: null, label: ATTENTION_TRACKING_LABEL, driver: null }],
  campaigns: [campaign(1), campaign(2, { name: null, flag: "no-results", results: 0, cpr: null })],
  channels: CHANNELS,
  aiTraffic: { current: 12, prior: 8, bySource: [{ source: "chatgpt.com", sessions: 12 }], byClient: [{ clientId: "c", businessName: "Cedar Dental", sessions: 12 }], clientsWithoutGa: 1, covered: true },
};

const page = (board: OverviewBoard | null) =>
  renderToStaticMarkup(
    React.createElement(OverviewAllClients, {
      kpis: KPIS,
      detailed: null,
      board,
      windowLabel: "Last 30 days",
      onOpenClient: () => {},
      onOpenCampaign: () => {},
    })
  );

const EMPTY_COPY = [
  "No client is clearly improving this period.",
  "Nothing needs attention.",
  "No visits from AI assistants this period.",
  "No ad campaigns in this period.",
  "No clients to show.",
];

it("loading board renders skeleton, not empty states", () => {
  const html = page(null);
  expect(html).toContain('role="status"');
  for (const copy of EMPTY_COPY) expect(html).not.toContain(copy);
  // The KPI row is there, with no change yet.
  expect(html).toContain("Cost per lead");
});

it("empty board renders every empty state", () => {
  const html = page(EMPTY_BOARD);
  for (const copy of EMPTY_COPY) expect(html).toContain(copy);
  expect(html).not.toContain('role="status"');
});

it("full board: lists, AI, campaigns and clients, no removed cards", () => {
  const html = page(FULL_BOARD);
  expect(html).toContain("Improving");
  expect(html).toContain("AI search traffic");
  expect(html).toContain("Campaigns");
  expect(html).toContain("Delta HVAC");
  expect(html).not.toContain("By search clicks");
  expect(html).not.toContain(">Ad spend</h3>");
  expect(html).not.toContain("Search clicks, all clients");
});

it("no Magnet text", () => {
  expect(page(FULL_BOARD)).not.toMatch(/magnet/i);
  expect(page(EMPTY_BOARD)).not.toMatch(/magnet/i);
});

it("a dash says why: not connected, or no profile data", () => {
  const cards = kpiCards(KPIS, SPARKS, "one", { ...NO_LINKS, gsc: true });
  const byKey = Object.fromEntries(cards.map((c) => [c.key, c]));
  expect(byKey.sessions.context).toBe("Not connected");
  expect(byKey.gscClicks.context).toBeUndefined();
  const gbp = kpiCards({ ...KPIS, gbpActions: { ...n(0), hasData: false } }, SPARKS, "one")[2];
  expect(gbp.context).toBe("No Business Profile data");
});

it("the KPI row prints the reason under a dash", () => {
  const html = renderToStaticMarkup(
    React.createElement(KpiRow, { cards: kpiCards(KPIS, SPARKS, "one", { ...NO_LINKS, gsc: true }) })
  );
  expect(html).toContain("Not connected");
});

