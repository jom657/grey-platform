import { geocodeServiceArea, parseServiceArea, stateFromAddress, MAX_AREA_CITIES } from "@/lib/photos/service-area";

describe("parseServiceArea", () => {
  it.each([
    ["Plano, TX; Frisco, TX", null, [["Plano", "TX"], ["Frisco", "TX"]]],
    ["Plano, Frisco, McKinney TX", null, [["Plano", "TX"], ["Frisco", "TX"], ["McKinney", "TX"]]],
    ["Plano TX | Fort Worth TX 76102", null, [["Plano", "TX"], ["Fort Worth", "TX"]]],
    ["Plano\nFrisco", "TX", [["Plano", "TX"], ["Frisco", "TX"]]],
    ["Austin, Texas and Round Rock, Texas", null, [["Austin", "TX"], ["Round Rock", "TX"]]],
    ["Albany New York", null, [["Albany", "NY"]]],
    ["Kansas City, MO", null, [["Kansas City", "MO"]]],
    ["Oregon City OR", null, [["Oregon City", "OR"]]],
    ["Dallas metro area and surrounding areas", "TX", [["Dallas", "TX"]]],
    ["Collin County, Plano", "TX", [["Plano", "TX"]]],
  ])("%j", (raw, def, expected) => {
    expect(parseServiceArea(raw, def).map((c) => [c.city, c.state])).toEqual(expected);
  });

  it("skips cities with no state anywhere", () => {
    expect(parseServiceArea("Springfield metro", null)).toEqual([]);
  });

  it("dedupes and caps", () => {
    const many = Array.from({ length: 20 }, (_, i) => `City${String.fromCharCode(65 + i)} TX`).join("; ");
    expect(parseServiceArea(`${many}; CityA TX`, null)).toHaveLength(MAX_AREA_CITIES);
    expect(parseServiceArea("Plano TX; plano, TX", null)).toHaveLength(1);
  });

  it("handles empty input", () => {
    expect(parseServiceArea(null, "TX")).toEqual([]);
  });
});

describe("stateFromAddress", () => {
  it("reads the state before the zip", () => {
    expect(stateFromAddress("123 Main St, Plano, TX 75024")).toBe("TX");
    expect(stateFromAddress("123 Main St, Plano, TX")).toBe("TX");
    expect(stateFromAddress("somewhere")).toBeNull();
  });
});

describe("geocodeServiceArea", () => {
  it("keeps found cities and lists the rest as skipped", async () => {
    const geocode = jest.fn(async (city: string) => (city === "Plano" ? { lat: 33, lng: -96.7 } : null));
    const r = await geocodeServiceArea(
      [{ city: "Plano", state: "TX" }, { city: "Nowhere", state: "TX" }],
      geocode,
      0
    );
    expect(r.points).toEqual([{ city: "Plano", state: "TX", lat: 33, lng: -96.7 }]);
    expect(r.skipped).toEqual(["Nowhere, TX"]);
  });

  it("treats a geocoder error as not found", async () => {
    const r = await geocodeServiceArea([{ city: "Plano", state: "TX" }], async () => { throw new Error("down"); }, 0);
    expect(r).toEqual({ points: [], skipped: ["Plano, TX"] });
  });
});
