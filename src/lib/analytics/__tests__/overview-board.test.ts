import { buildOverviewBoard, ATTENTION_TRACKING_LABEL } from "../overview-board";
import type { ClientHealth, ClientHealthRow, ClientTier } from "../analysis-types";
import type { ClientRow } from "../types";
import type { AiTraffic, CampaignRow, ClientCoverage } from "../../analytics-store/read";

function healthRow(id: string, score: number, tier: ClientTier, traffic: number | null = 10): ClientHealthRow {
  return {
    clientId: id,
    businessName: `Biz ${id}`,
    projectId: null,
    projectName: null,
    score,
    tier,
    subScores: { rank: null, traffic, leads: null, ads: null },
    totals: {} as ClientHealthRow["totals"],
  };
}
function clientRow(id: string, over: Partial<ClientRow> = {}): ClientRow {
  return {
    clientId: id,
    businessName: `Biz ${id}`,
    clientName: null,
    projectId: null,
    projectName: null,
    spend: 0,
    leads: 0,
    sessions: 0,
    gscClicks: 0,
    prior: { spend: 0, leads: 0, sessions: 0, gscClicks: 0 },
    ...over,
  };
}
const ai: AiTraffic = { current: 0, prior: 0, bySource: [], byClient: [], clientsWithoutGa: 0 };
function health(rows: ClientHealthRow[]): ClientHealth {
  return { windowLabel: "x", rows, distribution: {} as ClientHealth["distribution"], portfolioScore: null, clientsEvaluated: rows.length };
}
function build(
  hrows: ClientHealthRow[],
  opts: { coverage?: Record<string, ClientCoverage>; campaigns?: CampaignRow[]; rows?: ClientRow[] } = {}
) {
  return buildOverviewBoard({
    health: health(hrows),
    rows: opts.rows ?? hrows.map((h) => clientRow(h.clientId)),
    coverage: new Map(Object.entries(opts.coverage ?? {})),
    campaigns: opts.campaigns ?? [],
    channels: [],
    aiTraffic: ai,
  });
}
function camp(over: Partial<CampaignRow>): CampaignRow {
  return {
    key: "k" + Math.random(),
    clientId: "a",
    businessName: "Biz a",
    channel: "google-ads",
    name: "C",
    spend: 0,
    results: 0,
    spendPrior: null,
    resultsPrior: null,
    ...over,
  };
}

describe("buildOverviewBoard", () => {
  it("improving: rated >= 58 by score, max 5", () => {
    const scores = [57, 60, 90, 58, 65, 70, 80];
    const b = build(scores.map((s, i) => healthRow("c" + i, s, "growing")));
    expect(b.improving).toHaveLength(5);
    expect(b.improving[0].score).toBe(90);
    expect(b.improving.map((i) => i.score)).not.toContain(57);
    expect(b.improving.map((i) => i.score)).toEqual([90, 80, 70, 65, 60]);
  });

  it("needs attention: tracking first, then lowest scores, each once", () => {
    const b = build([
      healthRow("t", 50, "tracking-issue"),
      healthRow("a", 42, "stable"),
      healthRow("b", 41, "at-risk"),
      healthRow("c", 35, "at-risk"),
      healthRow("d", 20, "critical"),
    ]);
    expect(b.attention.map((i) => i.clientId)).toEqual(["t", "d", "c", "b"]);
    expect(b.attention[0].label).toBe(ATTENTION_TRACKING_LABEL);
    expect(b.attention[0].score).toBeNull();
    expect(ATTENTION_TRACKING_LABEL).toBe("Ads spending, no conversions tracked");
  });

  it("a new client is never in either list", () => {
    const b = build([healthRow("n", 0, "no-data", null)]);
    expect(b.clients[0].trend).toEqual({ kind: "new" });
    expect(b.improving).toHaveLength(0);
    expect(b.attention).toHaveLength(0);
  });

  it("uncovered figures have null prior", () => {
    const b = build([healthRow("a", 50, "stable")], {
      coverage: { a: { forms: false } },
      rows: [clientRow("a", { leads: 5, prior: { spend: 0, leads: 3, sessions: 0, gscClicks: 0 } })],
    });
    expect(b.clients[0].leadsPrior).toBeNull();
    expect(b.kpiCovered.leads).toBe(false);
  });

  it("covered figures keep their prior", () => {
    const b = build([healthRow("a", 50, "stable")], {
      coverage: { a: { forms: true, gsc: true } },
      rows: [clientRow("a", { leads: 5, prior: { spend: 0, leads: 3, sessions: 0, gscClicks: 7 } })],
    });
    expect(b.clients[0].leadsPrior).toBe(3);
    expect(b.clients[0].gscClicksPrior).toBe(7);
    expect(b.kpiCovered.leads).toBe(true);
  });

  it("spending, no results", () => {
    const b = build([], { campaigns: [camp({ spend: 100, results: 0 }), camp({ spend: 99.99, results: 0 })] });
    expect(b.campaigns.find((c) => c.spend === 100)!.flag).toBe("no-results");
    expect(b.campaigns.find((c) => c.spend === 99.99)!.flag).toBeNull();
  });

  it("cost per result up 50% with >= 3 prior results", () => {
    const cov = { a: { ads: true } };
    const up = build([healthRow("a", 50, "stable")], {
      coverage: cov,
      campaigns: [camp({ spend: 300, results: 3, spendPrior: 200, resultsPrior: 4 })],
    });
    expect(up.campaigns[0].flag).toBe("cpr-up");
    const few = build([healthRow("a", 50, "stable")], {
      coverage: cov,
      campaigns: [camp({ spend: 300, results: 3, spendPrior: 200, resultsPrior: 2 })],
    });
    expect(few.campaigns[0].flag).toBeNull();
  });

  it("campaign prior ignored when its source kind is uncovered", () => {
    const b = build([healthRow("a", 50, "stable")], {
      coverage: { a: { ads: false } },
      campaigns: [camp({ spend: 300, results: 3, spendPrior: 200, resultsPrior: 4 })],
    });
    expect(b.campaigns[0].cprPrior).toBeNull();
    expect(b.campaigns[0].flag).toBeNull();
  });

  it("flagged campaigns first", () => {
    const b = build([healthRow("a", 50, "stable")], {
      coverage: { a: { ads: true } },
      campaigns: [
        camp({ name: "plain-big", spend: 900, results: 9 }),
        camp({ name: "cpr", spend: 300, results: 3, spendPrior: 200, resultsPrior: 4 }),
        camp({ name: "none-small", spend: 100, results: 0 }),
        camp({ name: "none-big", spend: 500, results: 0 }),
      ],
    });
    expect(b.campaigns.map((c) => c.name)).toEqual(["none-big", "none-small", "cpr", "plain-big"]);
  });

  it("unnamed FB campaign with spend and no results is flagged", () => {
    const b = build([], { campaigns: [camp({ channel: "facebook-ads", name: null, spend: 150, results: 0 })] });
    expect(b.campaigns[0].flag).toBe("no-results");
    expect(b.campaigns[0].name).toBeNull();
  });

  it("campaign prior needs positive coverage: client absent from the map or kind missing", () => {
    const c = camp({ spend: 300, results: 3, spendPrior: 200, resultsPrior: 4 });
    const absent = build([], { campaigns: [c] });
    expect(absent.campaigns[0].cprPrior).toBeNull();
    expect(absent.campaigns[0].flag).toBeNull();
    const missingKind = build([healthRow("a", 50, "stable")], { coverage: { a: { fb: true } }, campaigns: [c] });
    expect(missingKind.campaigns[0].cprPrior).toBeNull();
    expect(missingKind.campaigns[0].flag).toBeNull();
  });
});
