/**
 * @jest-environment node
 */
import { splitReportDay } from "../../../../scripts/backfill-report-day";

describe("splitReportDay", () => {
  it("returns null without a line", () => {
    expect(splitReportDay("Just notes")).toBeNull();
  });
  it("finds the line anywhere and keeps the other lines", () => {
    expect(splitReportDay("Imported.\nReporting day: 18\nBlogs: yes")).toEqual({ raw: "18", rest: "Imported.\nBlogs: yes" });
  });
  it("is case-insensitive and handles CRLF", () => {
    expect(splitReportDay("A\r\nreporting DAY:  7 \r\nB")).toEqual({ raw: "7", rest: "A\r\nB" });
  });
  it("returns an empty rest when it was the only line", () => {
    expect(splitReportDay("Reporting day: 3")).toEqual({ raw: "3", rest: "" });
  });
  it("hands back a bad value as written", () => {
    expect(splitReportDay("Reporting day: 18th")?.raw).toBe("18th");
  });
});
