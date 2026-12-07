import { FALLBACK_ACCENT, accentPair } from "../accent-contrast";

describe("accentPair", () => {
  it("uses dark text on a light accent", () => {
    expect(accentPair("#f5d90a").foreground).toBe("#111827");
    expect(accentPair("#fff").foreground).toBe("#111827");
  });
  it("uses white text on a dark accent", () => {
    expect(accentPair("#0f6e6a")).toEqual({ accent: "#0f6e6a", foreground: "#ffffff" });
    expect(accentPair("#000000").foreground).toBe("#ffffff");
  });
  it("falls back to the theme pair when missing or invalid", () => {
    expect(accentPair(null)).toEqual(FALLBACK_ACCENT);
    expect(accentPair(undefined)).toEqual(FALLBACK_ACCENT);
    expect(accentPair("")).toEqual(FALLBACK_ACCENT);
    expect(accentPair("red; background:url(x)")).toEqual(FALLBACK_ACCENT);
    expect(FALLBACK_ACCENT).toEqual({ accent: "var(--foreground)", foreground: "var(--background)" });
  });
});
