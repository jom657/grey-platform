jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: {
    systemSettings: { upsert: jest.fn().mockResolvedValue({ seoAutopilotDailyRunCap: 40 }) },
    seoScan: { count: jest.fn() },
  },
}));

import prisma from "@/lib/prisma";
import { checkAutopilotRunAllowed } from "@/lib/seo-autopilot/limits";

const db = prisma as unknown as { seoScan: { count: jest.Mock } };
const now = new Date("2026-10-27T05:00:00Z"); // 13:00 PHT

test("allowed under the cap", async () => {
  db.seoScan.count.mockResolvedValue(12);
  expect(await checkAutopilotRunAllowed(now)).toEqual({ ok: true, used: 12, cap: 40 });
});

test("refused at the cap with a reason", async () => {
  db.seoScan.count.mockResolvedValue(40);
  const r = await checkAutopilotRunAllowed(now);
  expect(r.ok).toBe(false);
  if (!r.ok) expect(r.reason).toBe("Daily SEO Autopilot limit reached (40/40), resets at midnight PHT");
});

test("counts scans that ran the agent + regenerates since PHT midnight", async () => {
  db.seoScan.count.mockResolvedValue(0);
  await checkAutopilotRunAllowed(now);
  const where = db.seoScan.count.mock.calls.at(-1)[0].where;
  expect(where.startedAt.gte.toISOString()).toBe("2026-10-26T16:00:00.000Z");
  expect(where.OR).toEqual([{ ranAgent: true }, { kind: "REGENERATE" }]);
});
