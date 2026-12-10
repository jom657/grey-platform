import { clampPage, pageSlice, portalErrorText, sortClientRows, type ToolClientRow, type ToolStatus } from "../types";

const row = (name: string, status: ToolStatus): ToolClientRow => ({
  clientAccountId: name, businessName: name, status, problem: null, fixHref: null, last: null, next: null, mode: "",
});

describe("tool-page paging and sorting", () => {
  it("clamps pages", () => {
    expect(clampPage(undefined, 120)).toBe(1);
    expect(clampPage("0", 120)).toBe(1);
    expect(clampPage("-3", 120)).toBe(1);
    expect(clampPage("abc", 120)).toBe(1);
    expect(clampPage("9", 120)).toBe(3);
    expect(clampPage("2", 0)).toBe(1);
  });
  it("slices pages", () => {
    const p3 = pageSlice(Array.from({ length: 120 }, (_, i) => i), 3);
    expect({ page: p3.page, pages: p3.pages, total: p3.total }).toEqual({ page: 3, pages: 3, total: 120 });
    expect(p3.items).toEqual(Array.from({ length: 20 }, (_, i) => 100 + i));
  });
  it("sorts problem, setup, on, off, then name", () => {
    expect(sortClientRows([row("b", "on"), row("a", "off"), row("c", "problem"), row("d", "setup")]).map((r) => r.businessName)).toEqual(["c", "d", "b", "a"]);
  });
  it("words the publish error", () => {
    expect(portalErrorText("publish")).toBe("Publishing failed. Try again, or ask your account manager.");
    expect(portalErrorText("other")).toBe("Something went wrong. Ask your account manager.");
  });
});
