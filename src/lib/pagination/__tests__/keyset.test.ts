import { encodeCursor, decodeCursor } from "../keyset";

describe("keyset cursor", () => {
  it("round-trips strings, numbers and null", () => {
    const values = ["2026-12-01T00:00:00.000Z", null, 7, "id_1"];
    expect(decodeCursor(encodeCursor(values))).toEqual(values);
  });

  it("is opaque url-safe base64", () => {
    const c = encodeCursor(["a/b+c?", "é"]);
    expect(c).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(decodeCursor(c)).toEqual(["a/b+c?", "é"]);
  });

  it.each([
    ["garbage", "%%%not-base64%%%"],
    ["empty", ""],
    ["not json", Buffer.from("nope").toString("base64url")],
    ["json but not an array", Buffer.from('{"a":1}').toString("base64url")],
    ["empty array", Buffer.from("[]").toString("base64url")],
    ["wrong element types", Buffer.from('[{"x":1},true]').toString("base64url")],
  ])("returns null (first page) for a malformed cursor: %s", (_n, c) => {
    expect(decodeCursor(c)).toBeNull();
  });

  it("treats undefined/null input as no cursor", () => {
    expect(decodeCursor(undefined)).toBeNull();
    expect(decodeCursor(null)).toBeNull();
  });
});
