import { changeText } from "@/components/client-report/format";

describe("changeText", () => {
  it("count", () => {
    expect(changeText(31, 25, "count")).toEqual({ text: "6 more", good: true });
    expect(changeText(20, 25, "count")).toEqual({ text: "5 fewer", good: false });
    expect(changeText(5, null, "count")).toEqual({ text: "", good: null });
  });
  it("percent", () => {
    expect(changeText(142, 103, "percent")).toEqual({ text: "Up 38%", good: true });
    expect(changeText(610, 640, "percent")).toEqual({ text: "Down 5%", good: false });
    expect(changeText(100, 100, "percent")).toEqual({ text: "No change", good: null });
  });
  it("position (lower is better)", () => {
    expect(changeText(18.4, 21.5, "position")).toEqual({ text: "Up 3.1 places", good: true });
    expect(changeText(21.5, 18.4, "position")).toEqual({ text: "Down 3.1 places", good: false });
  });
});
