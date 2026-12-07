import { buildImprovements } from "../improvements";

const none = { movers: [], tiles: [], beforeAfter: null };

describe("buildImprovements", () => {
  it("writes a top-3 entry", () => {
    expect(
      buildImprovements({ ...none, movers: [{ query: "plumber austin", from: 8, to: 2 }] }),
    ).toEqual(['"plumber austin" moved from 8 to 2 on Google']);
  });

  it("writes reached position when there was no earlier position", () => {
    expect(
      buildImprovements({ ...none, movers: [{ query: "drain repair", from: null, to: 3 }] }),
    ).toEqual(['"drain repair" reached position 3 on Google']);
  });

  it("writes a top-10 entry", () => {
    expect(
      buildImprovements({ ...none, movers: [{ query: "a", from: 14, to: 9 }] }),
    ).toEqual(['"a" moved from 14 to 9 on Google']);
  });

  it("ignores a query that moved 5 to 4", () => {
    expect(buildImprovements({ ...none, movers: [{ query: "a", from: 5, to: 4 }] })).toEqual([]);
  });

  it("does not repeat a top-3 entrant as a top-10 entry and orders top 3 first", () => {
    const out = buildImprovements({
      ...none,
      movers: [
        { query: "ten", from: 15, to: 9 },
        { query: "three", from: 12, to: 3 },
      ],
    });
    expect(out).toEqual([
      '"three" moved from 12 to 3 on Google',
      '"ten" moved from 15 to 9 on Google',
    ]);
  });

  it("writes a tile rise", () => {
    expect(
      buildImprovements({
        ...none,
        tiles: [{ label: "Clicks", current: 120, prior: 100, floor: 25 }],
      }),
    ).toEqual(["Clicks up 20%"]);
  });

  it("ignores a 9% rise", () => {
    expect(
      buildImprovements({
        ...none,
        tiles: [{ label: "Clicks", current: 109, prior: 100, floor: 25 }],
      }),
    ).toEqual([]);
  });

  it("ignores a 20% fall", () => {
    expect(
      buildImprovements({
        ...none,
        tiles: [{ label: "Clicks", current: 80, prior: 100, floor: 25 }],
      }),
    ).toEqual([]);
  });

  it("ignores tiles below the floor, zero or null prior", () => {
    expect(
      buildImprovements({
        ...none,
        tiles: [
          { label: "Leads", current: 2, prior: 1, floor: 5 },
          { label: "Calls", current: 10, prior: 0, floor: 5 },
          { label: "Visits", current: 100, prior: null, floor: 50 },
        ],
      }),
    ).toEqual([]);
  });

  it("writes cost per lead falling 15% as down", () => {
    expect(
      buildImprovements({
        ...none,
        tiles: [{ label: "Cost per lead", current: 85, prior: 100, floor: 3, lowerIsBetter: true }],
      }),
    ).toEqual(["Cost per lead down 15%"]);
  });

  it("ignores lower-is-better rising", () => {
    expect(
      buildImprovements({
        ...none,
        tiles: [{ label: "Cost per lead", current: 130, prior: 100, floor: 3, lowerIsBetter: true }],
      }),
    ).toEqual([]);
  });

  it("writes more than 10x for 1,200%", () => {
    expect(
      buildImprovements({
        ...none,
        tiles: [{ label: "Leads", current: 130, prior: 10, floor: 3 }],
      }),
    ).toEqual(["Leads more than 10×"]);
  });

  it("writes before/after only when it rose, with thousands separators", () => {
    expect(
      buildImprovements({ ...none, beforeAfter: { fromMonth: "2026-06", from: 1200, to: 1500 } }),
    ).toEqual(["Search clicks went from 1,200 in June to 1,500 last month"]);
    expect(
      buildImprovements({ ...none, beforeAfter: { fromMonth: "2026-06", from: 1500, to: 1200 } }),
    ).toEqual([]);
  });

  it("caps at 5 in the stated order", () => {
    const out = buildImprovements({
      movers: [
        { query: "q1", from: 9, to: 1 },
        { query: "q2", from: null, to: 2 },
        { query: "q3", from: 20, to: 8 },
      ],
      tiles: [
        { label: "Clicks", current: 200, prior: 100, floor: 25 },
        { label: "Leads", current: 20, prior: 10, floor: 3 },
        { label: "Calls", current: 20, prior: 10, floor: 5 },
      ],
      beforeAfter: { fromMonth: "2026-01", from: 10, to: 20 },
    });
    expect(out).toEqual([
      '"q1" moved from 9 to 1 on Google',
      '"q2" reached position 2 on Google',
      '"q3" moved from 20 to 8 on Google',
      "Clicks up 100%",
      "Leads up 100%",
    ]);
  });

  it("skips a lower-is-better tile that fell to 0 (no 'down 100%')", () => {
    const tiles = [{ label: "Cost per lead", current: 0, prior: 60, floor: 0, lowerIsBetter: true }];
    expect(buildImprovements({ ...none, tiles })).toEqual([]);
    expect(buildImprovements({ ...none, tiles: [{ ...tiles[0], current: 40 }] })).toEqual(["Cost per lead down 33%"]);
  });

  it("returns [] when nothing qualifies", () => {
    expect(buildImprovements(none)).toEqual([]);
  });
});
