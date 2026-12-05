const clientFind = jest.fn();
const reportFind = jest.fn();
const draft = jest.fn();
jest.mock("@/lib/prisma", () => ({
  prisma: { clientAccount: { findMany: clientFind }, clientMonthlyReport: { findMany: reportFind } },
}));
jest.mock("@/lib/reports/monthly/draft", () => ({ draftMonthlyReport: (...a: unknown[]) => draft(...a) }));

import { draftDueReports, isReportDay } from "../schedule";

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
});
