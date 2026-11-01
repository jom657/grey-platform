import { finishedMonths, monthLabel, monthWindow, previousMonth } from "../month";

describe("monthWindow", () => {
  it("covers the calendar month against the previous calendar month", () => {
    expect(monthWindow("2026-09")).toEqual({
      currentStart: "2026-09-01",
      currentEnd: "2026-10-01",
      priorStart: "2026-08-01",
      priorEnd: "2026-09-01",
      days: 30,
    });
  });

  it("handles February and the year boundary", () => {
    expect(monthWindow("2026-03").priorStart).toBe("2026-02-01");
    expect(monthWindow("2027-01").priorStart).toBe("2026-12-01");
    expect(monthWindow("2026-12").currentEnd).toBe("2027-01-01");
    expect(monthWindow("2028-02").days).toBe(29);
  });
});

describe("month helpers", () => {
  it("lists finished months newest first, without the current one", () => {
    expect(finishedMonths(new Date("2026-10-31T12:00:00Z"), 3)).toEqual(["2026-09", "2026-08", "2026-07"]);
    expect(finishedMonths(new Date("2026-01-02T00:00:00Z"), 2)).toEqual(["2025-12", "2025-11"]);
  });

  it("steps back one month and labels months", () => {
    expect(previousMonth("2026-01")).toBe("2025-12");
    expect(previousMonth("2026-10")).toBe("2026-09");
    expect(monthLabel("2026-09")).toBe("September 2026");
  });
});
