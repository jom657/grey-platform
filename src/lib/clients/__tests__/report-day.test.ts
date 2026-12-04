/**
 * @jest-environment node
 */
import { parseReportDay } from "../report-day";
import { clientAccountCreateSchema, clientAccountPatchSchema } from "../schema";

describe("parseReportDay", () => {
  it("accepts 1-31 as number or string", () => {
    expect(parseReportDay("18")).toBe(18);
    expect(parseReportDay(1)).toBe(1);
    expect(parseReportDay(31)).toBe(31);
  });
  it("treats empty as null", () => {
    expect(parseReportDay(null)).toBeNull();
    expect(parseReportDay(undefined)).toBeNull();
    expect(parseReportDay("  ")).toBeNull();
  });
  it("throws on anything else", () => {
    expect(() => parseReportDay(0)).toThrow();
    expect(() => parseReportDay(32)).toThrow();
    expect(() => parseReportDay(1.5)).toThrow();
    expect(() => parseReportDay("18th")).toThrow();
    expect(() => parseReportDay(NaN)).toThrow();
  });
});

describe("reportDay in the client schemas", () => {
  it("patch parses it, leaves it alone when absent, clears on null", () => {
    expect(clientAccountPatchSchema.parse({ reportDay: "18" }).reportDay).toBe(18);
    expect(clientAccountPatchSchema.parse({}).reportDay).toBeUndefined();
    expect(clientAccountPatchSchema.parse({ reportDay: null }).reportDay).toBeNull();
    expect(clientAccountPatchSchema.safeParse({ reportDay: 40 }).success).toBe(false);
  });
  it("create accepts it", () => {
    expect(clientAccountCreateSchema.parse({ businessName: "A", agencyId: "a", reportDay: 5 }).reportDay).toBe(5);
  });
});
