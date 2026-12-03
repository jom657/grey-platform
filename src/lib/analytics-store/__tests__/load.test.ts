// Pure parts of the analytics load engine (Task C3): window planning, the
// distinct-metric guard, chunking, dictionary diffing, row validation, and the
// SQL builders (identifiers from the static specs only, values as parameters).
import { createHash } from "crypto";
import {
  FACT_TABLES,
  FACT_TABLE_NAMES,
  tableSpec,
  type TableSpec,
} from "../load-tables";
import {
  IDENT,
  MAX_PARAMS,
  assertSummable,
  buildMonthRollupSql,
  buildStageInsertSql,
  chunkRows,
  dictionaryCandidates,
  loadWindowOn,
  loadWindowsOn,
  monthMetricNames,
  planWindow,
  prepareRows,
  prepareTotals,
  stageColumns,
  textHash,
} from "../load";

describe("planWindow", () => {
  it("lists every day and every month the window touches (UTC, inclusive)", () => {
    expect(planWindow("2026-11-29", "2026-12-02")).toEqual({
      days: ["2026-11-29", "2026-11-30", "2026-12-01", "2026-12-02"],
      months: ["2026-11-01", "2026-12-01"],
      monthStart: "2026-11-01",
      monthEnd: "2027-01-01",
    });
  });

  it("handles a one-day window and leap days", () => {
    expect(planWindow("2028-02-29", "2028-02-29").days).toEqual(["2028-02-29"]);
  });

  it("refuses bad dates, reversed windows and windows over 400 days", () => {
    expect(() => planWindow("2026-02-30", "2026-03-01")).toThrow(/invalid date/);
    expect(() => planWindow("2026-12-1", "2026-12-02")).toThrow(/invalid date/);
    expect(() => planWindow("2026-12-03", "2026-12-02")).toThrow(/from .* after to/);
    expect(() => planWindow("2025-01-01", "2026-12-31")).toThrow(/at most 400 days/);
  });
});

describe("*_distinct metrics are never summed", () => {
  it("assertSummable refuses *_distinct names", () => {
    expect(() => assertSummable("total_users_distinct")).toThrow(/never summed/);
    expect(() => assertSummable("reach_distinct")).toThrow(/never summed/);
    expect(() => assertSummable("sessions")).not.toThrow();
  });

  it("no table spec sums a *_distinct column or metric into source_month", () => {
    for (const name of FACT_TABLE_NAMES) {
      const m = tableSpec(name).month;
      if (m?.from !== "agg") continue;
      for (const [metric, col] of Object.entries(m.metrics)) {
        expect([name, metric, col].join(":")).not.toMatch(/_distinct/);
      }
    }
  });

  it("the month rollup builder throws if a spec ever maps a *_distinct column", () => {
    const bad: TableSpec = {
      ...FACT_TABLES.ga_channel_day,
      month: { from: "agg", metricKind: "GOOGLE_GA", metrics: { total_users_distinct: "total_users_distinct" } },
    };
    expect(() => buildMonthRollupSql(bad, [8])).toThrow(/never summed/);
    const sneaky: TableSpec = {
      ...FACT_TABLES.ga_channel_day,
      month: { from: "agg", metricKind: "GOOGLE_GA", metrics: { sessions: "active_users_distinct" } },
    };
    expect(() => buildMonthRollupSql(sneaky, [4])).toThrow(/never summed/);
  });

  it("the GA month rollup sums only additive agg columns", () => {
    const sql = buildMonthRollupSql(FACT_TABLES.ga_channel_day, [4, 5, 6, 7]);
    expect(sql).toMatch(/sum\(a\.sessions\)/);
    expect(sql).not.toMatch(/distinct/i);
  });

  it("monthMetricNames lists the metrics a table owns in source_month", () => {
    expect(monthMetricNames(FACT_TABLES.lsa_lead)).toEqual(["lsa_leads", "lsa_charged_leads"]);
    expect(monthMetricNames(FACT_TABLES.lsa_lead_message)).toEqual([]);
  });
});

describe("chunkRows", () => {
  it("keeps each statement under the parameter cap and the row cap", () => {
    const chunks = chunkRows(10_000, 12);
    for (const [s, e] of chunks) {
      expect((e - s) * 12).toBeLessThanOrEqual(MAX_PARAMS);
      expect(e - s).toBeLessThanOrEqual(1000);
    }
    expect(chunks[0][0]).toBe(0);
    expect(chunks.at(-1)![1]).toBe(10_000);
    for (let i = 1; i < chunks.length; i++) expect(chunks[i][0]).toBe(chunks[i - 1][1]);
  });

  it("returns nothing for no rows and splits wide rows further", () => {
    expect(chunkRows(0, 5)).toEqual([]);
    const wide = chunkRows(500, 5000);
    expect(wide.every(([s, e]) => (e - s) * 5000 <= MAX_PARAMS)).toBe(true);
    expect(() => chunkRows(1, MAX_PARAMS + 1)).toThrow(/too many columns/);
  });
});

describe("dictionary diffing", () => {
  it("textHash is the first 16 bytes of sha256(utf8 text)", () => {
    const full = createHash("sha256").update("plumber near me", "utf8").digest();
    expect(textHash("plumber near me").equals(full.subarray(0, 16))).toBe(true);
    expect(textHash("é").length).toBe(16);
  });

  it("dictionaryCandidates gives each distinct text once, latest day, sorted by hash", () => {
    const rows = [
      { day: "2026-12-01", query_text: "b" },
      { day: "2026-12-03", query_text: "a" },
      { day: "2026-12-02", query_text: "b" },
      { day: "2026-12-01", query_text: "a" },
    ];
    const got = dictionaryCandidates(rows, "query_text");
    expect(got.map((g) => [g.text, g.lastSeen])).toEqual(
      [
        ["a", "2026-12-03"],
        ["b", "2026-12-02"],
      ].sort((x, y) => Buffer.compare(textHash(x[0]), textHash(y[0]))),
    );
    for (let i = 1; i < got.length; i++) expect(Buffer.compare(got[i - 1].hash, got[i].hash)).toBeLessThan(0);
  });
});

describe("prepareRows / prepareTotals", () => {
  const spec = FACT_TABLES.gsc_query_page_day;
  const row = (over: Record<string, unknown> = {}) => ({
    day: "2026-12-01",
    query_text: "q",
    page_url: "https://x.example/",
    clicks: 1,
    impressions: 10,
    position_x_impr: 25,
    ...over,
  });
  const days = ["2026-12-01", "2026-12-02"];

  it("accepts valid rows and orders values by the stage columns", () => {
    const out = prepareRows(spec, days, [row()]);
    expect(out).toHaveLength(1);
    expect(out[0]).toHaveLength(stageColumns(spec).length);
  });

  it("refuses rows outside the window, unknown keys, missing measures and bad numbers", () => {
    expect(() => prepareRows(spec, days, [row({ day: "2026-12-03" })])).toThrow(/outside the window/);
    expect(() => prepareRows(spec, days, [row({ ctr: 0.1 })])).toThrow(/unknown column ctr/);
    expect(() => prepareRows(spec, days, [row({ clicks: undefined })])).toThrow(/missing clicks/);
    expect(() => prepareRows(spec, days, [row({ clicks: 1.5 })])).toThrow(/clicks must be an integer/);
    expect(() => prepareRows(spec, days, [row({ impressions: "10; DROP TABLE x" })])).toThrow(/impressions must be an integer/);
    expect(() => prepareRows(spec, days, [row({ position_x_impr: Number.NaN })])).toThrow(/finite number/);
    expect(() => prepareRows(spec, days, [row({ query_text: "" })])).toThrow(/query_text must be a non-empty string/);
  });

  it("refuses two rows with the same grain", () => {
    expect(() => prepareRows(spec, days, [row(), row({ clicks: 2 })])).toThrow(/duplicate row/);
    expect(prepareRows(spec, days, [row(), row({ day: "2026-12-02" })])).toHaveLength(2);
  });

  it("fills defaults and nulls for optional record columns", () => {
    const lead = prepareRows(FACT_TABLES.lsa_lead, ["2026-12-01"], [
      { day: "2026-12-01", lead_id: "L1", created_at: "2026-12-01T10:00:00Z" },
    ]);
    const cols = stageColumns(FACT_TABLES.lsa_lead).map((c) => c.name);
    expect(lead[0][cols.indexOf("charged")]).toBe(false);
    expect(lead[0][cols.indexOf("consumer_name")]).toBeNull();
  });

  it("totals must cover every day of the window exactly once", () => {
    const t = (day: string) => ({ day, clicks: 5, impressions: 50, position_x_impr: 100 });
    expect(prepareTotals(spec, days, [t("2026-12-01"), t("2026-12-02")])).toHaveLength(2);
    expect(() => prepareTotals(spec, days, [t("2026-12-01")])).toThrow(/totals missing for 2026-12-02/);
    expect(() => prepareTotals(spec, days, [t("2026-12-01"), t("2026-12-01"), t("2026-12-02")])).toThrow(/duplicate totals/);
    expect(() => prepareTotals(spec, days, [t("2026-12-01"), t("2026-12-02"), t("2026-12-03")])).toThrow(/outside the window/);
    expect(() => prepareTotals(spec, days, [{ ...t("2026-12-01"), sessions: 1 }, t("2026-12-02")])).toThrow(/unknown column sessions/);
  });

  it("a table without totals refuses any", () => {
    expect(prepareTotals(FACT_TABLES.lsa_lead_message, days, [])).toEqual([]);
    expect(() => prepareTotals(FACT_TABLES.lsa_lead_message, days, [{ day: "2026-12-01" }])).toThrow(/has no daily totals/);
  });
});

describe("SQL builders", () => {
  it("every identifier in the specs is a plain lowercase name", () => {
    for (const name of FACT_TABLE_NAMES) {
      const s = tableSpec(name);
      const ids = [s.table, ...stageColumns(s).map((c) => c.name)];
      if (s.agg) ids.push(...s.agg.table.split("."), ...s.agg.columns.map((c) => c.name));
      for (const d of s.dims) if (d.kind !== "metric") ids.push(...d.dict.split("."), d.idColumn);
      for (const id of ids) expect([name, id, IDENT.test(id)]).toEqual([name, id, true]);
    }
  });

  it("the stage insert carries values only as typed parameters", () => {
    const spec = FACT_TABLES.gsc_query_page_day;
    const sql = buildStageInsertSql(spec, 2);
    const n = stageColumns(spec).length;
    expect(sql).toContain(`$${2 * n}::`);
    expect(sql).not.toContain(`$${2 * n + 1}`);
    expect(sql).toMatch(/\$1::date/);
    expect(sql).not.toMatch(/'/);
  });
});

describe("loadWindowOn transaction shape", () => {
  it("rolls back and rethrows when a step fails, after taking the per-source lock", async () => {
    const calls: string[] = [];
    const q = {
      query: jest.fn(async (sql: string) => {
        calls.push(sql.trim().split(/\s+/).slice(0, 3).join(" "));
        if (/FROM analytics_meta\.source/.test(sql)) return { rows: [], rowCount: 0 };
        return { rows: [], rowCount: 0 };
      }),
    };
    await expect(
      loadWindowOn(q as never, {
        sourceId: 42,
        table: "gsc_query_page_day",
        from: "2026-12-01",
        to: "2026-12-01",
        rows: [],
        totals: [{ day: "2026-12-01", clicks: 0, impressions: 0, position_x_impr: 0 }],
      }),
    ).rejects.toThrow(/source 42 not found/);
    expect(calls[0]).toBe("BEGIN");
    expect(calls).toContain("SET LOCAL lock_timeout");
    expect(calls.some((s) => s.startsWith("SELECT pg_advisory_xact_lock("))).toBe(true);
    expect(calls.at(-1)).toBe("ROLLBACK");
  });

  it("loadWindowsOn loads several tables of one window in ONE transaction; a failure in any rolls back all", async () => {
    const calls: string[] = [];
    const q = {
      query: jest.fn(async (sql: string) => {
        calls.push(sql.trim().split(/\s+/).slice(0, 3).join(" "));
        if (/FROM analytics_meta\.source/.test(sql)) return { rows: [{ client_key: 1, kind: "GOOGLE_GSC", active: true }], rowCount: 1 };
        if (/RETURNING run_id/.test(sql)) return { rows: [{ run_id: 7 }], rowCount: 1 };
        if (/FROM analytics_meta\.metric/.test(sql)) {
          return { rows: ["clicks", "impressions", "position_x_impr"].map((name, i) => ({ metric_id: i + 1, name, additive: true })), rowCount: 3 };
        }
        return { rows: [], rowCount: 0 };
      }),
    };
    const day = "2026-12-01";
    await expect(
      loadWindowsOn(q as never, [
        { sourceId: 42, table: "gsc_query_page_day", from: day, to: day, rows: [], totals: [{ day, clicks: 0, impressions: 0, position_x_impr: 0 }] },
        // Second table: the source is GSC, so a CallRail table is refused mid-transaction.
        { sourceId: 42, table: "callrail_call", from: day, to: day, rows: [], totals: [{ day, calls: 0, answered_calls: 0, first_time_calls: 0, duration_seconds: 0 }] },
      ]),
    ).rejects.toThrow(/needs CALLRAIL/);
    expect(calls.filter((s) => s === "BEGIN")).toHaveLength(1);
    expect(calls).not.toContain("COMMIT");
    expect(calls.at(-1)).toBe("ROLLBACK");
  });

  it("validates input before opening a transaction", async () => {
    const q = { query: jest.fn() };
    await expect(
      loadWindowOn(q as never, {
        sourceId: 0,
        table: "gsc_query_page_day",
        from: "2026-12-01",
        to: "2026-12-01",
        rows: [],
        totals: [],
      }),
    ).rejects.toThrow(/invalid source id/);
    expect(q.query).not.toHaveBeenCalled();
  });
});
