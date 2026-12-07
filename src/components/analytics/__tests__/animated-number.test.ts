import { formatFigure, parseFigure } from "../AnimatedNumber";

describe("AnimatedNumber figure parsing", () => {
  it("reads the number, prefix, suffix and precision of a formatted figure", () => {
    expect(parseFigure("1,234")).toEqual({ prefix: "", num: 1234, suffix: "", decimals: 0, grouped: true });
    expect(parseFigure("$1.25k")).toEqual({ prefix: "$", num: 1.25, suffix: "k", decimals: 2, grouped: false });
    expect(parseFigure("12.5%")).toEqual({ prefix: "", num: 12.5, suffix: "%", decimals: 1, grouped: false });
    expect(parseFigure("$39.15")).toMatchObject({ prefix: "$", num: 39.15, decimals: 2 });
  });

  it("leaves figures it can't count as they are", () => {
    expect(parseFigure("—")).toBeNull();
    expect(parseFigure("1:23")).toBeNull();
    expect(parseFigure("")).toBeNull();
  });

  it("formats an in-between value in the same shape", () => {
    const p = parseFigure("12,840")!;
    expect(formatFigure(p, 6420.4)).toBe("6,420");
    expect(formatFigure(p, 0)).toBe("0");
    const money = parseFigure("$9.87k")!;
    expect(formatFigure(money, 4.5)).toBe("$4.50k");
  });
});
