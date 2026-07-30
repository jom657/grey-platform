import { deleteMode, countAnswered } from "@/lib/onboarding/builder-delete";

describe("deleteMode", () => {
  it("purges when nothing references the row", () => {
    expect(deleteMode(0)).toBe("purge");
  });
  it("retires when a client has data", () => {
    expect(deleteMode(1)).toBe("retire");
    expect(deleteMode(12)).toBe("retire");
  });
});

describe("countAnswered — per field", () => {
  const rows = [
    { answers: JSON.stringify({ a: "x", b: "" }) },
    { answers: JSON.stringify({ a: "", b: "y" }) },
    { answers: null },
    { answers: "not-json" },
  ];
  it("counts only rows that answered the given field", () => {
    expect(countAnswered(rows, "a")).toBe(1);
    expect(countAnswered(rows, "b")).toBe(1);
    expect(countAnswered(rows, "missing")).toBe(0);
  });
});

describe("countAnswered — any field", () => {
  it("counts rows with at least one real value", () => {
    const rows = [
      { answers: JSON.stringify({ a: "x" }) },
      { answers: JSON.stringify({ a: "", b: "" }) },
      { answers: JSON.stringify({}) },
      { answers: null },
    ];
    expect(countAnswered(rows)).toBe(1);
  });
});

describe("countAnswered — value semantics", () => {
  it("treats false and 0 as real answers", () => {
    expect(countAnswered([{ answers: JSON.stringify({ x: false }) }], "x")).toBe(1);
    expect(countAnswered([{ answers: JSON.stringify({ x: 0 }) }], "x")).toBe(1);
  });
  it("treats empty string, empty array, and whitespace as blank", () => {
    expect(countAnswered([{ answers: JSON.stringify({ x: "" }) }], "x")).toBe(0);
    expect(countAnswered([{ answers: JSON.stringify({ x: [] }) }], "x")).toBe(0);
    expect(countAnswered([{ answers: JSON.stringify({ x: "   " }) }], "x")).toBe(0);
  });
  it("treats a non-empty multiselect array as answered", () => {
    expect(countAnswered([{ answers: JSON.stringify({ x: ["a", "b"] }) }], "x")).toBe(1);
  });
});
