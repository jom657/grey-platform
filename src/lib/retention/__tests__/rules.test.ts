import { readFileSync } from "fs";
import path from "path";

jest.mock("@/lib/prisma", () => ({ __esModule: true, default: {}, prisma: {} }));
jest.mock("@/lib/platform/heartbeat", () => ({ heartbeat: jest.fn(async () => undefined) }));
jest.mock("@/lib/scheduler-heartbeat", () => ({ recordBeat: jest.fn(), markSchedulerStarted: jest.fn() }));

import { RETENTION_RULES, KEPT_FOR_GOOD, CASCADES_WITH } from "../rules";
import { buildBatchSql, runRetention } from "../run";
import { runNightlyRetention } from "../nightly";
import { heartbeat } from "@/lib/platform/heartbeat";

const root = path.resolve(__dirname, "../../../..");
const schema = readFileSync(path.join(root, "prisma/schema.prisma"), "utf8");
const models = [...schema.matchAll(/^model (\w+) \{/gm)].map((m) => m[1]);

describe("retention rules cover every model", () => {
  it("each Prisma model has a rule, a cascade parent, or a keptForGood reason", () => {
    const ruled = new Set(RETENTION_RULES.map((r) => r.table));
    const missing = models.filter((m) => !ruled.has(m) && !(m in CASCADES_WITH) && !(m in KEPT_FOR_GOOD));
    expect(missing).toEqual([]);
  });

  it("nothing is both ruled and kept, and no entry names a model that does not exist", () => {
    const ruled = new Set(RETENTION_RULES.map((r) => r.table));
    const all = new Set(models);
    expect(Object.keys(KEPT_FOR_GOOD).filter((m) => ruled.has(m) || m in CASCADES_WITH)).toEqual([]);
    expect([...ruled, ...Object.keys(CASCADES_WITH), ...Object.keys(KEPT_FOR_GOOD)].filter((m) => !all.has(m))).toEqual([]);
    for (const reason of Object.values(KEPT_FOR_GOOD)) expect(reason.length).toBeGreaterThan(10);
  });

  it("decided AgentProposal rule keeps open actions", () => {
    const rule = RETENTION_RULES.find((r) => r.name === "AgentProposal.decided");
    expect(rule?.extraWhere).toContain("'PENDING'");
    expect(rule?.extraWhere).toContain("'RUNNING'");
    expect(rule?.extraWhere).toContain("'FAILED'");
  });

  it("AgentMessage really cascades from its conversation", () => {
    const block = schema.match(/model AgentMessage \{[\s\S]*?\n\}/)![0];
    expect(block).toMatch(/conversation\s+AgentConversation\s+@relation\([^)]*onDelete: Cascade/);
    expect(CASCADES_WITH.AgentMessage).toBe("AgentConversation");
  });

  it("agent chat messages and files really cascade from their chat", () => {
    const message = schema.match(/model AgentChatMessage \{[\s\S]*?\n\}/)![0];
    expect(message).toMatch(/chat\s+AgentChat\s+@relation\([^)]*onDelete: Cascade/);
    const file = schema.match(/model AgentFile \{[\s\S]*?\n\}/)![0];
    expect(file).toMatch(/chat\s+AgentChat\s+@relation\([^)]*onDelete: Cascade/);
    expect(CASCADES_WITH.AgentChatMessage).toBe("AgentChat");
    expect(CASCADES_WITH.AgentFile).toBe("AgentChat");
  });

  it("website build messages and files really cascade from their build", () => {
    for (const model of ["WebsiteMessage", "WebsiteFile"]) {
      const block = schema.match(new RegExp(`model ${model} \\{[\\s\\S]*?\\n\\}`))![0];
      expect(block).toMatch(/build\s+WebsiteBuild\s+@relation\([^)]*onDelete: Cascade/);
      expect(CASCADES_WITH[model]).toBe("WebsiteBuild");
    }
  });

  it("a website build goes after 730 days, and never while it has a message from that time", () => {
    const rule = RETENTION_RULES.find((r) => r.name === "WebsiteBuild.idle");
    expect(rule).toMatchObject({ table: "WebsiteBuild", action: "delete", olderThan: { column: "updatedAt", days: 730 } });
    expect(rule?.extraWhere).toBe(
      `NOT EXISTS (SELECT 1 FROM "WebsiteMessage" m WHERE m."buildId" = "WebsiteBuild"."id" AND m."createdAt" >= $1)`,
    );
  });

  it("rule names are unique, batch is 5000 and every rule's table and time column exist in the schema", () => {
    expect(new Set(RETENTION_RULES.map((r) => r.name)).size).toBe(RETENTION_RULES.length);
    for (const r of RETENTION_RULES) {
      expect(r.batch).toBe(5000);
      const block = schema.match(new RegExp(`model ${r.table} \\{[\\s\\S]*?\\n\\}`))![0];
      expect(block).toMatch(new RegExp(`^\\s+${r.olderThan.column}\\s`, "m"));
      for (const c of Object.keys(r.columns ?? {})) expect(block).toMatch(new RegExp(`^\\s+${c}\\s`, "m"));
      // The batched pick orders by the time column, so one index must lead with it.
      const idx = [...block.matchAll(/@@index\(\[([^\]]+)\]/g)].map((m) => m[1].split(",")[0].trim().replace(/\(.*/, ""));
      expect(idx).toContain(r.olderThan.column);
    }
  });
});

describe("batch SQL", () => {
  it("limits each batch with a parameter, orders by the time column and locks with SKIP LOCKED", () => {
    for (const r of RETENTION_RULES) {
      const sql = buildBatchSql(r, false);
      expect(sql).toContain("LIMIT $2");
      expect(sql).toContain(`ORDER BY "${r.olderThan.column}"`);
      expect(sql).toContain("FOR UPDATE SKIP LOCKED");
      expect(sql).not.toContain("starts_with");
      expect(buildBatchSql(r, true)).toContain(`starts_with("id", $3)`);
    }
  });
});

describe("scope guard", () => {
  it("refuses an empty idPrefix, which would match every row", async () => {
    await expect(runRetention(new Date(), { idPrefix: "" })).rejects.toThrow(/idPrefix must not be empty/);
  });

  it("qualifies the overdue guard columns with the Notification table", () => {
    const sql = buildBatchSql(RETENTION_RULES.find((r) => r.name === "Notification.read")!, false);
    expect(sql).toContain('"Notification"."taskId"');
    expect(sql).toContain('"Notification"."type"');
  });
});

describe("scheduler wiring", () => {
  it("the nightly job calls runRetention with a date and no scope, then pings the heartbeat", async () => {
    const run = jest.fn(async () => ({ A: 1 }));
    await runNightlyRetention(run, async () => 0);
    expect(run).toHaveBeenCalledTimes(1);
    const args = run.mock.calls[0] as unknown[];
    expect(args).toHaveLength(1);
    expect(args[0]).toBeInstanceOf(Date);
    expect(heartbeat).toHaveBeenCalledWith("retention");
  });

  it("a failed run does not ping the heartbeat", async () => {
    (heartbeat as jest.Mock).mockClear();
    jest.spyOn(console, "error").mockImplementation(() => undefined);
    await runNightlyRetention(async () => {
      throw new Error("boom");
    }, async () => 0);
    expect(heartbeat).not.toHaveBeenCalled();
  });

  it("sweeps stale uploads after the rules; a failed sweep is logged and never stops the job", async () => {
    (heartbeat as jest.Mock).mockClear();
    const errors = jest.spyOn(console, "error").mockImplementation(() => undefined);
    const sweep = jest.fn(async () => 2);
    await runNightlyRetention(async () => ({ A: 1 }), sweep);
    expect(sweep).toHaveBeenCalledTimes(1);
    expect(heartbeat).toHaveBeenCalledWith("retention");

    (heartbeat as jest.Mock).mockClear();
    await runNightlyRetention(async () => ({ A: 1 }), async () => {
      throw new Error("sweep down");
    });
    expect(heartbeat).toHaveBeenCalledWith("retention");
    expect(errors).toHaveBeenCalledWith(expect.stringContaining("stale uploads and transcripts"), expect.anything());

    // A failed rules run still sweeps.
    const sweep2 = jest.fn(async () => 0);
    await runNightlyRetention(async () => {
      throw new Error("boom");
    }, sweep2);
    expect(sweep2).toHaveBeenCalledTimes(1);
  });

  it("scheduler.ts schedules runNightlyRetention and never calls runRetention itself", () => {
    const src = readFileSync(path.join(root, "src/lib/scheduler.ts"), "utf8");
    expect(src).toMatch(/cron\.schedule\("[^"]+", \(\) => runNightlyRetention\(\)\)/);
    expect(src).not.toMatch(/runRetention\(/);
  });
});
