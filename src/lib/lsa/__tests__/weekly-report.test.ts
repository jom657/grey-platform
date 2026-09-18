import { computeWeeklyStats, formatWeeklyReport } from "@/lib/lsa/weekly-report";

const NOW = new Date("2026-09-15T00:00:00.000Z");
const daysAgo = (n: number) => new Date(NOW.getTime() - n * 86_400_000);

function lead(over: Partial<Parameters<typeof computeWeeklyStats>[0][number]>) {
  return {
    leadType: "MESSAGE",
    leadCharged: null,
    creditState: null,
    status: "NEW",
    callCategory: null,
    leadCreatedAt: daysAgo(1),
    ...over,
  };
}

describe("computeWeeklyStats", () => {
  it("buckets current vs prior week and counts type/charge/credit/status", () => {
    const rows = [
      lead({ leadType: "PHONE_CALL", leadCharged: true, leadCreatedAt: daysAgo(1) }),
      lead({ leadType: "MESSAGE", leadCharged: true, status: "RESPONDED", leadCreatedAt: daysAgo(2) }),
      lead({ leadType: "PHONE_CALL", creditState: "CREDITED", leadCharged: true, leadCreatedAt: daysAgo(3) }),
      // prior week
      lead({ leadCreatedAt: daysAgo(9) }),
      lead({ leadCreatedAt: daysAgo(10) }),
      // older than prior window — ignored
      lead({ leadCreatedAt: daysAgo(30) }),
    ];
    const s = computeWeeklyStats(rows, NOW);
    expect(s.total).toBe(3);
    expect(s.priorTotal).toBe(2);
    expect(s.calls).toBe(2);
    expect(s.messages).toBe(1);
    expect(s.charged).toBe(2); // credited lead counts as credited, not charged
    expect(s.credited).toBe(1);
    expect(s.responded).toBe(1);
  });

  it("counts call outcome categories only for analyzed calls", () => {
    const rows = [
      lead({ leadType: "PHONE_CALL", callCategory: "WON" }),
      lead({ leadType: "PHONE_CALL", callCategory: "SPAM" }),
      lead({ leadType: "PHONE_CALL", callCategory: null }),
    ];
    const s = computeWeeklyStats(rows, NOW);
    expect(s.won).toBe(1);
    expect(s.spam).toBe(1);
    expect(s.analyzedCalls).toBe(2);
  });
});

describe("formatWeeklyReport", () => {
  it("renders the summary with a delta and hides outcomes when no calls analyzed", () => {
    const s = computeWeeklyStats(
      [lead({ leadCreatedAt: daysAgo(1) }), lead({ leadCreatedAt: daysAgo(9) })],
      NOW
    );
    const text = formatWeeklyReport("Founders Roofing", s, NOW);
    expect(text).toContain("Founders Roofing");
    expect(text).toContain("Leads: 1");
    expect(text).not.toContain("Call outcomes");
  });

  it("shows call outcomes when calls were analyzed", () => {
    const s = computeWeeklyStats([lead({ leadType: "PHONE_CALL", callCategory: "WON" })], NOW);
    const text = formatWeeklyReport(null, s, NOW);
    expect(text).toContain("Call outcomes:");
    expect(text).toContain("1 won");
  });
});
