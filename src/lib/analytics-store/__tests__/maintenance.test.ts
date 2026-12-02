// Task C5: retention and vacuum statements against a fake connection. DETACH
// ... CONCURRENTLY and VACUUM can't run in a transaction block, so no BEGIN may
// ever be sent on the maintenance connection.
import { dropExpiredPartitions, maintenanceUrl, vacuumClosedMonth, analyzeParents, type MaintClient } from "../maintenance";

const NOW = new Date("2026-12-03T02:00:00Z");

function fakeClient(leaves: { parent: string; leaf: string; bound: string; pending?: boolean }[], owner = true) {
  const sent: string[] = [];
  const c: MaintClient = {
    query: jest.fn(async (sql: string) => {
      sent.push(sql.replace(/\s+/g, " ").trim());
      if (/FROM pg_inherits/.test(sql)) {
        return { rows: leaves.map((l) => ({ parent: l.parent, leaf: l.leaf, bound: l.bound, detach_pending: !!l.pending })) };
      }
      if (/pg_has_role/.test(sql)) return { rows: [{ ok: owner }] };
      if (/FROM pg_partitioned_table/.test(sql)) return { rows: [{ parent: "ga_event_day" }, { parent: "gsc_query_page_day" }] };
      return { rows: [] };
    }) as unknown as MaintClient["query"],
  };
  return { c, sent };
}

const LEAVES = [
  { parent: "gsc_query_page_day", leaf: "gsc_query_page_day_p202506", bound: "FOR VALUES FROM ('2025-06-01') TO ('2025-07-01')" },
  { parent: "ga_event_day", leaf: "ga_event_day_p202505", bound: "FOR VALUES FROM ('2025-05-01') TO ('2025-06-01')", pending: true },
  { parent: "gsc_query_page_day", leaf: "gsc_query_page_day_p202512", bound: "FOR VALUES FROM ('2025-12-01') TO ('2026-01-01')" },
  { parent: "lsa_lead", leaf: "lsa_lead_p202001", bound: "FOR VALUES FROM ('2020-01-01') TO ('2020-02-01')" },
];

describe("dropExpiredPartitions", () => {
  it("detaches concurrently (or finalizes a pending detach), then drops; never inside a transaction", async () => {
    const { c, sent } = fakeClient(LEAVES);
    const dropped = await dropExpiredPartitions(c, NOW);
    expect(dropped).toEqual(["gsc_query_page_day_p202506", "ga_event_day_p202505"]);
    expect(sent).toContain(
      'ALTER TABLE analytics_fact."gsc_query_page_day" DETACH PARTITION analytics_fact."gsc_query_page_day_p202506" CONCURRENTLY',
    );
    expect(sent).toContain('DROP TABLE analytics_fact."gsc_query_page_day_p202506"');
    expect(sent).toContain('ALTER TABLE analytics_fact."ga_event_day" DETACH PARTITION analytics_fact."ga_event_day_p202505" FINALIZE');
    expect(sent).toContain('DROP TABLE analytics_fact."ga_event_day_p202505"');
    expect(sent.some((s) => /lsa_lead_p202001|p202512/.test(s) && /DROP|DETACH/.test(s))).toBe(false);
    expect(sent.some((s) => /^(BEGIN|START TRANSACTION)/i.test(s))).toBe(false);
    // Fails fast behind a busy table instead of queueing users behind it.
    expect(sent.some((s) => /^SET lock_timeout/.test(s))).toBe(true);
  });

  it("test scoping: only the named leaves are considered", async () => {
    const { c } = fakeClient(LEAVES);
    expect(await dropExpiredPartitions(c, NOW, { leaves: ["ga_event_day_p202505"] })).toEqual(["ga_event_day_p202505"]);
    await expect(dropExpiredPartitions(c, NOW, { leaves: [] })).rejects.toThrow(/leaves/);
  });

  it("refuses when the maintenance role doesn't own the analytics tables", async () => {
    const { c, sent } = fakeClient(LEAVES, false);
    await expect(dropExpiredPartitions(c, NOW)).rejects.toThrow(/own/);
    expect(sent.some((s) => /DROP|DETACH/.test(s))).toBe(false);
  });
});

describe("vacuum and analyze", () => {
  it("month close runs VACUUM (FREEZE, ANALYZE) on each leaf of the closed month only", async () => {
    const { c, sent } = fakeClient([
      { parent: "gsc_query_page_day", leaf: "gsc_query_page_day_p202610", bound: "FOR VALUES FROM ('2026-10-01') TO ('2026-11-01')" },
      { parent: "lsa_lead", leaf: "lsa_lead_p202610", bound: "FOR VALUES FROM ('2026-10-01') TO ('2026-11-01')" },
      { parent: "lsa_lead", leaf: "lsa_lead_p202611", bound: "FOR VALUES FROM ('2026-11-01') TO ('2026-12-01')" },
    ]);
    expect(await vacuumClosedMonth(c, NOW)).toEqual(["gsc_query_page_day_p202610", "lsa_lead_p202610"]);
    expect(sent).toContain('VACUUM (FREEZE, ANALYZE) analytics_fact."gsc_query_page_day_p202610"');
    expect(sent).toContain('VACUUM (FREEZE, ANALYZE) analytics_fact."lsa_lead_p202610"');
    expect(sent.some((s) => s.includes("p202611") && s.startsWith("VACUUM"))).toBe(false);
    expect(sent.some((s) => /^BEGIN/i.test(s))).toBe(false);
  });

  it("weekly ANALYZE covers every partitioned parent (autovacuum never analyzes them)", async () => {
    const { c, sent } = fakeClient([]);
    expect(await analyzeParents(c)).toEqual(["ga_event_day", "gsc_query_page_day"]);
    expect(sent).toContain('ANALYZE analytics_fact."ga_event_day"');
    expect(sent).toContain('ANALYZE analytics_fact."gsc_query_page_day"');
  });
});

describe("maintenanceUrl", () => {
  const ENV = { ...process.env };
  afterEach(() => {
    process.env = { ...ENV };
  });

  it("is ANALYTICS_MAINT_URL, null when unset, refused when not a platform_* database", () => {
    delete process.env.ANALYTICS_MAINT_URL;
    expect(maintenanceUrl()).toBeNull();
    process.env.ANALYTICS_MAINT_URL = "postgresql://u:p@h:5432/platform_dev";
    expect(maintenanceUrl()).toBe("postgresql://u:p@h:5432/platform_dev");
    process.env.ANALYTICS_MAINT_URL = "postgresql://u:p@h:5432/magnet";
    expect(() => maintenanceUrl()).toThrow(/platform_/);
  });
});
