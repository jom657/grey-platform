// Task C5: nightly plan, backfill and retention rules (analytics store design
// §5 re-pull windows, §6 backfill, §7–8 retention). Pure functions plus the
// backfill runner with injected dependencies; nothing here touches a database.
import {
  BACKFILL_CHUNK_DAYS,
  BACKFILL_DAYS,
  BackfillRunner,
  DEFAULT_FRESHNESS_MAX_SKIP_SHARE,
  PAUSED_FETCHERS,
  expectedLoadedThrough,
  freshnessReport,
  FINALITY_LAG_DAYS,
  KIND_FETCHERS,
  REPULL_WINDOWS,
  addMonths,
  backfillTarget,
  fetchJobId,
  inHoursWindow,
  interleaveByAgency,
  isWeeklyRun,
  jobsForWindows,
  parseHoursWindow,
  planWindows,
  runBackfill,
  type PlanSource,
} from "../jobs";
import {
  DETAIL_RETENTION_MONTHS,
  PERSONAL_FIELDS,
  PERSONAL_RETENTION_MONTHS,
  RETENTION_DROP_TABLES,
  dictPruneSql,
  expiredLeaves,
  monthToFreeze,
  parseLeafBound,
  personalNullSql,
  retentionCutoff,
  type LeafInfo,
} from "../maintenance";

const WITH = { kind: "AGENCY", features: ["tool:analytics"] };
const src = (
  sourceId: number,
  kind: PlanSource["kind"],
  timeZone: string | null = null,
  active = true,
  agency: PlanSource["agency"] = WITH,
): PlanSource => ({ sourceId, kind, timeZone, active, agency });

// Thursday 2026-12-03 08:15 UTC = 00:15 Pacific (PST) on Dec 3.
const NIGHT = new Date("2026-12-03T08:15:00Z");

describe("re-pull windows (design §5)", () => {
  it("are the spec's values", () => {
    expect(REPULL_WINDOWS).toEqual({
      gsc: { nightly: 4 },
      ga4: { nightly: 3 },
      ads: { nightly: 30, weekly: 90 },
      "fb-ads": { nightly: 30, weekly: 90 },
      lsa: { nightly: 7, weekly: 30 },
      gbp: { nightly: 7, weekly: 30 },
      callrail: { nightly: 2 },
      ghl: { nightly: 2 },
    });
    // Search Console final data lags 2–3 days (§1): never pull inside it.
    expect(FINALITY_LAG_DAYS.gsc).toBe(3);
    for (const f of ["ga4", "ads", "fb-ads", "lsa", "gbp", "callrail", "ghl"] as const) expect(FINALITY_LAG_DAYS[f]).toBe(1);
  });

  it("KIND_FETCHERS matches the C4 fetcher registry", async () => {
    const { FETCHERS } = await import("../fetch");
    for (const [kind, list] of Object.entries(FETCHERS)) {
      expect(KIND_FETCHERS[kind as PlanSource["kind"]]).toEqual(list.map((f) => f.name));
    }
  });
});

describe("planWindows", () => {
  const sources = [
    src(1, "GOOGLE_GSC"), // always Pacific Time
    src(2, "GOOGLE_GA", "UTC"),
    src(3, "GOOGLE_ADS", "America/New_York"),
    src(4, "GOOGLE_GBP"),
    src(5, "FACEBOOK_ADS", "Asia/Manila"),
    src(6, "CALLRAIL"),
    src(7, "GHL"),
    src(8, "GOOGLE_GSC", null, false), // inactive: never planned
  ];

  it("nightly emits the exact windows, ending before each source's finality lag", () => {
    const w = planWindows(sources, NIGHT, { weekly: false, outboundMode: "off" });
    expect(w).toEqual([
      { sourceId: 1, fetcher: "gsc", from: "2026-11-27", to: "2026-11-30", runKind: "nightly" },
      { sourceId: 2, fetcher: "ga4", from: "2026-11-30", to: "2026-12-02", runKind: "nightly" },
      { sourceId: 3, fetcher: "ads", from: "2026-11-03", to: "2026-12-02", runKind: "nightly" },
      { sourceId: 3, fetcher: "lsa", from: "2026-11-26", to: "2026-12-02", runKind: "nightly" },
      { sourceId: 4, fetcher: "gbp", from: "2026-11-26", to: "2026-12-02", runKind: "nightly" },
      { sourceId: 5, fetcher: "fb-ads", from: "2026-11-03", to: "2026-12-02", runKind: "nightly" },
    ]);
  });

  it("CallRail is paused (PAUSED_FETCHERS) and comes back by taking it out of the set", () => {
    expect([...PAUSED_FETCHERS]).toEqual(["callrail"]);
    expect(planWindows([src(6, "CALLRAIL")], NIGHT, { weekly: false, outboundMode: "live" })).toEqual([]);
    expect(planWindows([src(6, "CALLRAIL")], NIGHT, { weekly: false, outboundMode: "off", paused: new Set() })).toEqual([
      { sourceId: 6, fetcher: "callrail", from: "2026-12-01", to: "2026-12-02", runKind: "nightly" },
    ]);
  });

  it("weekly widens Ads, Facebook Ads, GBP and LSA (90 / 90 / 30 / 30 days)", () => {
    const w = planWindows(sources, NIGHT, { weekly: true, outboundMode: "off" });
    const by = (id: number, f: string) => w.find((x) => x.sourceId === id && x.fetcher === f);
    expect(by(3, "ads")).toEqual({ sourceId: 3, fetcher: "ads", from: "2026-09-04", to: "2026-12-02", runKind: "weekly" });
    expect(by(5, "fb-ads")).toMatchObject({ from: "2026-09-04", to: "2026-12-02", runKind: "weekly" });
    expect(by(4, "gbp")).toMatchObject({ from: "2026-11-03", to: "2026-12-02", runKind: "weekly" });
    // Sources without a weekly window keep their nightly one.
    expect(by(1, "gsc")).toMatchObject({ from: "2026-11-27", to: "2026-11-30", runKind: "nightly" });
    // LSA: a disputed lead can be credited weeks later.
    expect(by(3, "lsa")).toMatchObject({ from: "2026-11-03", to: "2026-12-02", runKind: "weekly" });
  });

  it("HighLevel is fetched only when OUTBOUND_MODE is live (its tokens connect at switch-over)", () => {
    for (const mode of ["off", "test"] as const) {
      expect(planWindows(sources, NIGHT, { weekly: false, outboundMode: mode }).some((x) => x.fetcher === "ghl")).toBe(false);
    }
    const live = planWindows(sources, NIGHT, { weekly: false, outboundMode: "live" });
    expect(live.find((x) => x.fetcher === "ghl")).toEqual({
      sourceId: 7,
      fetcher: "ghl",
      from: "2026-12-01",
      to: "2026-12-02",
      runKind: "nightly",
    });
  });

  it("uses the source's own day: a Pacific source before midnight is still on the previous day", () => {
    // 07:30 UTC = 23:30 PST Dec 2.
    const w = planWindows([src(1, "GOOGLE_GSC"), src(2, "GOOGLE_GA", "America/Los_Angeles")], new Date("2026-12-03T07:30:00Z"), {
      weekly: false,
      outboundMode: "off",
    });
    expect(w[0]).toMatchObject({ from: "2026-11-26", to: "2026-11-29" });
    expect(w[1]).toMatchObject({ from: "2026-11-29", to: "2026-12-01" });
  });

  it("isWeeklyRun is Sunday (UTC)", () => {
    expect(isWeeklyRun(new Date("2026-12-06T08:15:00Z"))).toBe(true);
    expect(isWeeklyRun(NIGHT)).toBe(false);
  });

  it("plans one job per (source, fetcher, window) — design §6 — with a stable, BullMQ-safe id", () => {
    const jobs = jobsForWindows([{ sourceId: 6, fetcher: "callrail", from: "2026-12-01", to: "2026-12-02", runKind: "nightly" }], "2026-12-03");
    expect(jobs).toEqual([{ sourceId: 6, fetcher: "callrail", from: "2026-12-01", to: "2026-12-02", runKind: "nightly", planDay: "2026-12-03" }]);
    const id = fetchJobId(jobs[0]);
    expect(id).toBe("af-6-callrail");
    expect(fetchJobId({ ...jobs[0], planDay: "2026-12-04", from: "2026-12-02", to: "2026-12-03" })).toBe(id);
    expect(id).not.toContain(":");
  });

  it("a weekday plan is one job per source and fetcher (85 → 7 jobs for a client with every source; CallRail paused)", () => {
    const all = [
      src(1, "GOOGLE_GSC"),
      src(2, "GOOGLE_GA"),
      src(3, "GOOGLE_ADS"),
      src(4, "GOOGLE_GBP"),
      src(5, "FACEBOOK_ADS"),
      src(6, "CALLRAIL"),
      src(7, "GHL"),
    ];
    expect(jobsForWindows(planWindows(all, NIGHT, { weekly: false, outboundMode: "live" }), "2026-12-03")).toHaveLength(7);
    expect(jobsForWindows(planWindows(all, NIGHT, { weekly: true, outboundMode: "live" }), "2026-12-03")).toHaveLength(7);
  });

  it("agencies without tool:analytics get no jobs, the house agency included (no exemption)", () => {
    const off = { kind: "AGENCY", features: ["tool:gbp"] };
    const houseOff = { kind: "HOUSE", features: [] };
    const houseOn = { kind: "HOUSE", features: ["tool:analytics"] };
    const w = planWindows(
      [
        src(1, "GOOGLE_GSC", null, true, off),
        src(2, "GOOGLE_GA", "UTC", true, houseOff),
        src(3, "GOOGLE_GBP", null, true, WITH),
        src(4, "GOOGLE_GSC", null, true, houseOn),
      ],
      NIGHT,
      { weekly: false, outboundMode: "off" },
    );
    expect(w.map((x) => x.sourceId)).toEqual([3, 4]);
  });
});

describe("backfill (design §6)", () => {
  it("covers the last 90 days per source, LSA and GBP included, and nothing for the others", () => {
    expect(BACKFILL_DAYS).toEqual({ gsc: 90, ga4: 90, ads: 90, "fb-ads": 90, lsa: 90, gbp: 90 });
    expect(backfillTarget(NIGHT, src(1, "GOOGLE_GSC"), "gsc")).toBe("2026-09-04");
    expect(backfillTarget(NIGHT, src(2, "GOOGLE_GA", "UTC"), "ga4")).toBe("2026-09-04");
    expect(backfillTarget(NIGHT, src(3, "GOOGLE_ADS", "UTC"), "ads")).toBe("2026-09-04");
    expect(backfillTarget(NIGHT, src(3, "GOOGLE_ADS", "UTC"), "lsa")).toBe("2026-09-04");
    expect(backfillTarget(NIGHT, src(4, "GOOGLE_GBP", "UTC"), "gbp")).toBe("2026-09-04");
    expect(backfillTarget(NIGHT, src(6, "CALLRAIL"), "callrail")).toBeNull();
  });

  it("addMonths clamps to the month's last day", () => {
    expect(addMonths("2026-12-31", -10)).toBe("2026-02-28");
    expect(addMonths("2024-03-31", -1)).toBe("2024-02-29");
    expect(addMonths("2026-12-03", -16)).toBe("2025-08-03");
  });

  it("the hours window is all day by default, env-overridable and may wrap midnight", () => {
    // 30 days of history is a handful of requests: a newly linked source fills in right away.
    const def = parseHoursWindow(undefined);
    expect(def).toEqual({ startMin: 0, endMin: 1440 });
    for (const t of ["00:00", "05:59", "12:00", "23:59"]) expect(inHoursWindow(new Date(`2026-12-03T${t}:00Z`), def)).toBe(true);
    const night = parseHoursWindow("01:00-06:00");
    expect(inHoursWindow(new Date("2026-12-03T05:59:00Z"), night)).toBe(true);
    expect(inHoursWindow(new Date("2026-12-03T06:00:00Z"), night)).toBe(false);
    const wrap = parseHoursWindow("22:00-04:00");
    expect(inHoursWindow(new Date("2026-12-03T23:00:00Z"), wrap)).toBe(true);
    expect(inHoursWindow(new Date("2026-12-03T03:00:00Z"), wrap)).toBe(true);
    expect(inHoursWindow(new Date("2026-12-03T12:00:00Z"), wrap)).toBe(false);
    expect(() => parseHoursWindow("25:00-02:00")).toThrow();
  });

  it("a third backfill waits until one of the first two finishes, then starts at once (no wait for the next tick)", async () => {
    const release: Record<string, () => void> = {};
    const started: string[] = [];
    // Sources whose history doesn't reach the target yet (A leaves once done).
    const pending = new Set(["A", "B", "C"]);
    const runner = new BackfillRunner({
      max: 2,
      gateOpen: async () => true,
      candidates: async () => [...pending].map((k) => ({ key: k })),
      run: (c) =>
        new Promise<void>((resolve) => {
          started.push(c.key);
          release[c.key] = () => {
            pending.delete(c.key);
            resolve();
          };
        }),
    });
    expect(await runner.tick()).toEqual(["A", "B"]);
    expect(started).toEqual(["A", "B"]);
    // Still full: C keeps waiting, A and B aren't started twice.
    expect(await runner.tick()).toEqual([]);
    expect(runner.running()).toEqual(["A", "B"]);
    release.A();
    await runner.settled("A");
    await runner.idle();
    expect(started).toEqual(["A", "B", "C"]);
    expect(runner.running().sort()).toEqual(["B", "C"]);
  });

  it("publishes what's loading and what's waiting, in the order it will start", async () => {
    const snaps: [string[], string[]][] = [];
    const runner = new BackfillRunner({
      max: 1,
      gateOpen: async () => true,
      candidates: async () => ["A", "B", "C"].map((k) => ({ key: k })),
      run: () => new Promise<void>(() => {}),
      publish: (running, queued) => snaps.push([running, queued]),
    });
    await runner.tick();
    expect(snaps.at(-1)).toEqual([["A"], ["B", "C"]]);
    // Full: still publishes (a newly linked source shows as queued at once), starts nothing.
    expect(await runner.tick()).toEqual([]);
    expect(snaps.length).toBe(2);
  });

  it("a tick asked for while one runs is done right after it, never alongside", async () => {
    let calls = 0;
    let open!: () => void;
    const gate = new Promise<void>((r) => (open = r));
    const runner = new BackfillRunner({
      max: 2,
      gateOpen: async () => {
        calls++;
        if (calls === 1) await gate;
        return true;
      },
      candidates: async () => [],
      run: async () => {},
    });
    const first = runner.tick();
    expect(await runner.tick()).toEqual([]);
    open();
    await first;
    expect(calls).toBe(2);
  });

  it("interleaveByAgency takes turns between agencies, each in its own order", () => {
    const items = [
      { key: "a1", agencyId: "A" },
      { key: "a2", agencyId: "A" },
      { key: "a3", agencyId: "A" },
      { key: "b1", agencyId: "B" },
      { key: "c1", agencyId: "C" },
      { key: "c2", agencyId: "C" },
    ];
    expect(interleaveByAgency(items).map((i) => i.key)).toEqual(["a1", "b1", "c1", "a2", "c2", "a3"]);
    expect(interleaveByAgency([])).toEqual([]);
  });

  it("starts nothing while the gate is closed (outside off-hours, or disk check red)", async () => {
    const run = jest.fn(async () => {});
    const runner = new BackfillRunner({ max: 2, gateOpen: async () => false, candidates: async () => [{ key: "A" }], run });
    expect(await runner.tick()).toEqual([]);
    expect(run).not.toHaveBeenCalled();
  });

  describe("runBackfill (one window per step, loaded atomically)", () => {
    const base = { sourceId: 9, fetcher: "ads" as const, target: "2025-11-03", end: "2026-12-02", chunkDays: 30 };

    it("creates the partitions first, then walks back one window at a time from the oldest loaded day", async () => {
      let oldest: string | null = "2026-01-10";
      const calls: string[] = [];
      await runBackfill(
        { ...base, target: "2025-11-20" },
        {
          gateOpen: async () => true,
          ensurePartitions: async (from: string) => {
            calls.push(`partitions ${from}`);
          },
          oldestLoaded: async () => oldest,
          runWindow: async (from: string, to: string) => {
            calls.push(`${from}..${to}`);
            oldest = from;
            return { status: "loaded" as const, rows: 1 };
          },
        },
      );
      expect(calls).toEqual(["partitions 2025-11-01", "2025-12-11..2026-01-09", "2025-11-20..2025-12-10"]);
    });

    it("starts at the window end when nothing is loaded yet", async () => {
      const windows: string[] = [];
      let oldest: string | null = null;
      await runBackfill(
        { ...base, target: "2026-11-25", chunkDays: 5 },
        {
          gateOpen: async () => true,
          ensurePartitions: async () => {},
          oldestLoaded: async () => oldest,
          runWindow: async (from, to) => {
            windows.push(`${from}..${to}`);
            oldest = from;
            return { status: "loaded", rows: 0 };
          },
        },
      );
      expect(windows).toEqual(["2026-11-28..2026-12-02", "2026-11-25..2026-11-27"]);
    });

    it("stops when the gate closes, and on the first window that doesn't load (retried from the same day next time)", async () => {
      let open = 2;
      let oldest: string | null = "2026-01-10";
      const windows: string[] = [];
      await runBackfill(base, {
        gateOpen: async () => open-- > 0,
        ensurePartitions: async () => {},
        oldestLoaded: async () => oldest,
        runWindow: async (from, to) => {
          windows.push(`${from}..${to}`);
          oldest = from;
          return { status: "loaded", rows: 0 };
        },
      });
      expect(windows).toEqual(["2025-12-11..2026-01-09", "2025-11-11..2025-12-10"]);

      const windows2: string[] = [];
      await runBackfill(base, {
        gateOpen: async () => true,
        ensurePartitions: async () => {},
        oldestLoaded: async () => "2026-01-10",
        runWindow: async (from, to) => {
          windows2.push(`${from}..${to}`);
          return { status: "skipped", reason: "login broken" };
        },
      });
      expect(windows2).toEqual(["2025-12-11..2026-01-09"]);
    });

    it("stops if a load doesn't move the watermark (never loops on one window)", async () => {
      const runWindow = jest.fn(async () => ({ status: "loaded" as const, rows: 0 }));
      await runBackfill(base, { gateOpen: async () => true, ensurePartitions: async () => {}, oldestLoaded: async () => "2026-01-10", runWindow });
      expect(runWindow).toHaveBeenCalledTimes(1);
    });

    it("chunk sizes: range sources 30 days a request; per-day sources 7", () => {
      expect(BACKFILL_CHUNK_DAYS).toEqual({ gsc: 7, ga4: 7, ads: 30, "fb-ads": 30, lsa: 30, gbp: 30 });
    });
  });
});

describe("freshness check (the nightly dead-man ping, Phase C review I-3)", () => {
  const sources = [src(1, "GOOGLE_GSC"), src(2, "GOOGLE_GA", "UTC"), src(3, "GOOGLE_GBP"), src(4, "GHL"), src(5, "CALLRAIL")];
  // 13:30 UTC: GSC (PT) expected through 2026-11-30, others through 2026-12-02.
  const CHECK = new Date("2026-12-03T13:30:00Z");

  it("expects each planned source loaded through its nightly window's end", () => {
    const exp = expectedLoadedThrough(sources, CHECK, "off");
    expect([...exp.entries()]).toEqual([
      [1, "2026-11-30"],
      [2, "2026-12-02"],
      [3, "2026-12-02"],
    ]); // HighLevel isn't planned outside live; CallRail is paused
  });

  it("is ok only when the share of fresh sources reaches the threshold; login skips don't count against it", () => {
    const exp = expectedLoadedThrough(sources, CHECK, "off");
    const wm = new Map([
      [1, { loadedThrough: "2026-11-30", lastError: null }],
      [2, { loadedThrough: "2026-12-02", lastError: null }],
      [3, { loadedThrough: "2026-11-01", lastError: "gbp: login access_denied: refused" }],
    ]);
    const r = freshnessReport(exp, wm, 0.95, { maxSkipShare: 0.5 });
    expect(r).toMatchObject({ expected: 3, fresh: 2, loginSkipped: 1, stale: [], ok: true });

    const behind = new Map([...wm, [2, { loadedThrough: "2026-12-01", lastError: null }]]);
    const r2 = freshnessReport(exp, behind, 0.95, { maxSkipShare: 0.5 });
    expect(r2.ok).toBe(false);
    expect(r2.stale).toEqual([2]);
    // A source that never loaded is stale.
    const r3 = freshnessReport(exp, new Map([[1, { loadedThrough: "2026-11-30", lastError: null }]]), 0.5, { maxSkipShare: 0.5 });
    expect(r3.stale).toEqual([2, 3]);
    expect(r3.ok).toBe(false);
  });

  // Phase C re-review N-2: a systemic failure (API disabled, developer token
  // suspended, dead grey grant) skips every source of a kind; that must not ping.
  const skipped = (n: number) => ({ loadedThrough: null, lastError: `ga4: login access_denied: GA4 returned 403 (${n})` });

  it("every source skipped: the check fails (no green ping)", () => {
    const exp = new Map([[1, "2026-12-02"], [2, "2026-12-02"], [3, "2026-12-02"]]);
    const wm = new Map([[1, skipped(1)], [2, skipped(2)], [3, skipped(3)]]);
    const r = freshnessReport(exp, wm, 0.95);
    expect(r.ok).toBe(false);
    expect(r.skipFailures).toEqual(expect.arrayContaining([expect.objectContaining({ kind: "all", share: 1 })]));
  });

  it("a kind whose skipped share passes the threshold (default 20%) fails and is named, even when the overall share is fine", () => {
    // 10 sources: 8 GSC loaded, 2 GA4 both skipped. Overall skips 20% (not above), GA4 100%.
    const ids = Array.from({ length: 10 }, (_, i) => i + 1);
    const exp = new Map(ids.map((id) => [id, "2026-12-02"]));
    const kinds = new Map(ids.map((id) => [id, id <= 8 ? "GOOGLE_GSC" : "GOOGLE_GA"]));
    const wm = new Map(ids.map((id) => [id, id <= 8 ? { loadedThrough: "2026-12-02", lastError: null } : skipped(id)]));
    const r = freshnessReport(exp, wm, 0.95, { kinds });
    expect(r.ok).toBe(false);
    expect(r.skipFailures.map((f) => f.kind)).toEqual(["GOOGLE_GA"]);
    expect(DEFAULT_FRESHNESS_MAX_SKIP_SHARE).toBe(0.2);
    // Below the threshold for every kind: green.
    const few = new Map(ids.map((id) => [id, id === 10 ? skipped(id) : { loadedThrough: "2026-12-02", lastError: null }]));
    const kinds2 = new Map(ids.map((id) => [id, "GOOGLE_GSC"]));
    expect(freshnessReport(exp, few, 0.95, { kinds: kinds2 }).ok).toBe(true);
  });
});

describe("retention (design §7–8)", () => {
  const leaf = (parent: string, from: string, to: string, detachPending = false): LeafInfo => ({
    parent,
    leaf: `${parent}_p${from.slice(0, 7).replace("-", "")}`,
    from,
    to,
    detachPending,
  });

  it("cutoffs are 16 months for detail and 25 for personal fields", () => {
    expect(DETAIL_RETENTION_MONTHS).toBe(16);
    expect(PERSONAL_RETENTION_MONTHS).toBe(25);
    expect(retentionCutoff(NIGHT, 16)).toBe("2025-08-03");
    expect(retentionCutoff(NIGHT, 25)).toBe("2024-11-03");
  });

  it("drops only detail partitions wholly older than 16 months", () => {
    const leaves = [
      leaf("gsc_query_page_day", "2025-07-01", "2025-08-01"), // ends before the cutoff: drop
      leaf("gsc_query_page_day", "2025-08-01", "2025-09-01"), // holds 2025-08-03: keep
      leaf("ga_event_day", "2024-01-01", "2024-02-01"), // drop
      leaf("ads_campaign_day", "2025-06-01", "2025-07-01", true), // drop (finalize the pending detach)
      leaf("gbp_metric_day", "2020-01-01", "2020-02-01"), // kept for good
      leaf("lsa_lead", "2020-01-01", "2020-02-01"), // metrics kept for good
      leaf("callrail_call", "2020-01-01", "2020-02-01"),
      leaf("ghl_form", "2020-01-01", "2020-02-01"),
    ];
    expect(expiredLeaves(leaves, NIGHT).map((l) => l.leaf)).toEqual([
      "gsc_query_page_day_p202507",
      "ga_event_day_p202401",
      "ads_campaign_day_p202506",
    ]);
  });

  it("the drop list is the 16-month detail set from §1", () => {
    expect([...RETENTION_DROP_TABLES].sort()).toEqual(
      [
        "ads_campaign_day",
        "fb_campaign_day",
        "ga_channel_day",
        "ga_country_day",
        "ga_event_day",
        "ga_page_title_day",
        "ga_source_medium_day",
        "gsc_query_page_day",
      ].sort(),
    );
  });

  it("parses a partition bound", () => {
    expect(parseLeafBound("FOR VALUES FROM ('2025-07-01') TO ('2025-08-01')")).toEqual({ from: "2025-07-01", to: "2025-08-01" });
    expect(parseLeafBound("DEFAULT")).toBeNull();
  });

  it("personal-field nulling keeps the row (counts) and nulls only the personal columns", () => {
    expect(Object.keys(PERSONAL_FIELDS).sort()).toEqual(["callrail_call", "ghl_call", "ghl_form", "lsa_lead", "lsa_lead_message"]);
    expect(PERSONAL_FIELDS.lsa_lead.columns).toEqual(["consumer_name", "consumer_phone", "consumer_email"]);
    expect(PERSONAL_FIELDS.ghl_form.columns).toEqual(["contact_name", "contact_email", "contact_phone", "fields"]);
    const sql = personalNullSql("lsa_lead", false);
    expect(sql).toMatch(/^UPDATE analytics_fact\.lsa_lead /);
    expect(sql).not.toMatch(/DELETE/i);
    expect(sql).toContain('"consumer_name" = NULL');
    expect(sql).toContain("personal_nulled_at = now()");
    expect(sql).toContain("day < $1::date");
    expect(sql).toContain("personal_nulled_at IS NULL");
    expect(sql).toContain("LIMIT $2");
    expect(sql).not.toContain("$3");
    expect(personalNullSql("lsa_lead", true)).toContain("client_key = ANY($3::int[])");
    // Counts and categories stay: no measure or category column is touched.
    expect(sql).not.toMatch(/lead_type|charged|category/);
  });

  it("dictionary prune deletes only unreferenced entries last seen before the cutoff", () => {
    const sql = dictPruneSql({ dim: "gsc_query", id: "query_id", fact: "gsc_query_page_day" }, true);
    expect(sql).toContain("DELETE FROM analytics_dim.gsc_query d");
    expect(sql).toContain("d.last_seen < $1::date");
    expect(sql).toContain("NOT EXISTS (SELECT 1 FROM analytics_fact.gsc_query_page_day f WHERE f.client_key = d.client_key AND f.query_id = d.query_id)");
    expect(sql).toContain("d.client_key = ANY($2::int[])");
  });

  it("month close freezes the month that has left the 30-day re-pull window", () => {
    expect(monthToFreeze(new Date("2026-12-03T03:00:00Z"))).toEqual({ from: "2026-10-01", to: "2026-11-01" });
    expect(monthToFreeze(new Date("2027-01-03T03:00:00Z"))).toEqual({ from: "2026-11-01", to: "2026-12-01" });
  });
});
