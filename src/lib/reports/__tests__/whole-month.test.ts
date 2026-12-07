import { isWholeMonth, wholeMonth } from "../months";

describe("wholeMonth", () => {
  it("runs from the 1st to the last day of the month", () => {
    expect(wholeMonth("2026-11")).toEqual({ start: "2026-11-01", end: "2026-11-30" });
    expect(wholeMonth("2026-12")).toEqual({ start: "2026-12-01", end: "2026-12-31" });
    expect(wholeMonth("2028-02")).toEqual({ start: "2028-02-01", end: "2028-02-29" });
  });
});

describe("isWholeMonth", () => {
  it("is true only for the 1st to the last day of one calendar month", () => {
    expect(isWholeMonth("2026-11-01", "2026-11-30")).toBe(true);
    expect(isWholeMonth("2026-11-01", "2026-11-29")).toBe(false);
    expect(isWholeMonth("2026-11-02", "2026-11-30")).toBe(false);
    expect(isWholeMonth("2026-10-15", "2026-11-14")).toBe(false);
    expect(isWholeMonth("2026-10-01", "2026-11-30")).toBe(false);
  });
});
