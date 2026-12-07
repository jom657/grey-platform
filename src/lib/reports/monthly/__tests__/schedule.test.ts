const clientFind = jest.fn();
const reportFind = jest.fn();
const draft = jest.fn();
jest.mock("@/lib/prisma", () => ({
  prisma: { clientAccount: { findMany: clientFind }, clientMonthlyReport: { findMany: reportFind } },
}));
jest.mock("@/lib/reports/monthly/draft", () => ({ draftMonthlyReport: (...a: unknown[]) => draft(...a) }));

import { draftDueReports, isReportDay, isReportDayDue } from "../schedule";

const d = (s: string) => new Date(`${s}T13:00:00Z`);

beforeEach(() => {
  jest.clearAllMocks();
  jest.spyOn(console, "error").mockImplementation(() => {});
});

describe("isReportDay", () => {
  it("31 is true on Feb 28 2027 and false on Feb 27", () => {
    expect(isReportDay(31, d("2027-02-28"))).toBe(true);
    expect(isReportDay(31, d("2027-02-27"))).toBe(false);
  });
  it("null is false", () => {
    expect(isReportDay(null, d("2027-02-28"))).toBe(false);
  });
});

describe("isReportDayDue (today or earlier this month)", () => {
  it("is due on the report day and on every later day of the month, not before", () => {
    expect(isReportDayDue(6, d("2026-12-05"))).toBe(false);
    expect(isReportDayDue(6, d("2026-12-06"))).toBe(true);
    expect(isReportDayDue(6, d("2026-12-20"))).toBe(true);
    expect(isReportDayDue(1, d("2026-12-01"))).toBe(true);
  });
  it("a day past the month's end counts on the last day", () => {
    expect(isReportDayDue(31, d("2027-02-27"))).toBe(false);
    expect(isReportDayDue(31, d("2027-02-28"))).toBe(true);
  });
  it("null is never due", () => {
    expect(isReportDayDue(null, d("2026-12-31"))).toBe(false);
  });
});

describe("draftDueReports", () => {
  const now = d("2026-12-06");
  const clients = [
    { id: "c1", agencyId: "a1", reportDay: 6 },
    { id: "c2", agencyId: "a1", reportDay: 6 },
    { id: "c3", agencyId: "a2", reportDay: 9 },
  ];

  it("skips clients that already have last month's report", async () => {
    clientFind.mockResolvedValue(clients);
    reportFind.mockResolvedValue([{ clientAccountId: "c1" }]);
    draft.mockResolvedValue({ id: "r", aiError: null });
    expect(await draftDueReports(now)).toEqual({ drafted: 1, failed: 0 });
    expect(draft).toHaveBeenCalledTimes(1);
    expect(draft).toHaveBeenCalledWith("a1", "c2", "2026-11", { userId: null, now });
  });

  it("counts a failure and keeps going", async () => {
    clientFind.mockResolvedValue(clients);
    reportFind.mockResolvedValue([]);
    draft.mockRejectedValueOnce(new Error("boom")).mockResolvedValue({ id: "r", aiError: null });
    expect(await draftDueReports(now)).toEqual({ drafted: 1, failed: 1 });
    expect(draft).toHaveBeenCalledTimes(2);
  });

  it("catches up a report day missed earlier this month, and never drafts a later one", async () => {
    clientFind.mockResolvedValue([
      { id: "missed", agencyId: "a1", reportDay: 3 },
      { id: "today", agencyId: "a1", reportDay: 6 },
      { id: "later", agencyId: "a2", reportDay: 9 },
    ]);
    reportFind.mockResolvedValue([]);
    draft.mockResolvedValue({ id: "r", aiError: null });
    expect(await draftDueReports(now)).toEqual({ drafted: 2, failed: 0 });
    expect(draft.mock.calls.map((c) => c[1]).sort()).toEqual(["missed", "today"]);
    expect(reportFind).toHaveBeenCalledWith(expect.objectContaining({ where: { month: "2026-11", clientAccountId: { in: ["missed", "today"] } } }));
  });

  it("reads only ACTIVE clients with a report day", async () => {
    clientFind.mockResolvedValue([]);
    expect(await draftDueReports(now)).toEqual({ drafted: 0, failed: 0 });
    expect(clientFind).toHaveBeenCalledWith(expect.objectContaining({ where: { status: "ACTIVE", reportDay: { not: null } } }));
    expect(draft).not.toHaveBeenCalled();
  });

  it("drafts one client at a time", async () => {
    clientFind.mockResolvedValue(clients);
    reportFind.mockResolvedValue([]);
    let running = 0;
    let most = 0;
    draft.mockImplementation(async () => {
      running++;
      most = Math.max(most, running);
      await new Promise((r) => setTimeout(r, 5));
      running--;
      return { id: "r", aiError: null };
    });
    await draftDueReports(now);
    expect(most).toBe(1);
  });
});
