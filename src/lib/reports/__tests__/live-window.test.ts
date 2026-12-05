import { liveWindow, monthToDateWindow } from "../months";

const at = (iso: string) => new Date(`${iso}T12:00:00Z`);

describe("monthToDateWindow", () => {
  it("compares the month so far with the same days of the month before", () => {
    expect(monthToDateWindow("2026-12", "2026-12-02")).toEqual({
      currentStart: "2026-12-01",
      currentEnd: "2026-12-03",
      priorStart: "2026-11-01",
      priorEnd: "2026-11-03",
      days: 2,
    });
  });
  it("caps the prior window at the 1st of the month", () => {
    const w = monthToDateWindow("2026-12", "2026-12-31");
    expect(w.priorStart).toBe("2026-11-01");
    expect(w.priorEnd).toBe("2026-12-01");
    expect(w.days).toBe(31);
    expect(monthToDateWindow("2026-03", "2026-03-30").priorEnd).toBe("2026-03-01");
  });
});

describe("liveWindow", () => {
  it("ends at the oldest source that keeps up", () => {
    const r = liveWindow(at("2026-12-10"), [
      { kind: "gsc", through: "2026-12-07" },
      { kind: "ga", through: "2026-12-09" },
    ]);
    expect(r).toMatchObject({ through: "2026-12-07", stale: [] });
    if ("win" in r) expect(r.win.days).toBe(7);
  });
  it("lists sources more than 5 days behind the freshest as stale", () => {
    const r = liveWindow(at("2026-12-20"), [
      { kind: "gsc", through: "2026-12-17" },
      { kind: "ga", through: "2026-12-19" },
      { kind: "gbp", through: "2026-12-03" },
    ]);
    expect(r).toMatchObject({ through: "2026-12-17", stale: [{ kind: "gbp", through: "2026-12-03" }] });
  });
  it("falls back with fewer than 3 days or no data", () => {
    expect(liveWindow(at("2026-12-02"), [{ kind: "ga", through: "2026-11-30" }])).toMatchObject({ fallback: true, startsOn: "2026-12-05" });
    expect(liveWindow(at("2026-12-04"), [{ kind: "ga", through: "2026-12-02" }])).toMatchObject({ fallback: true });
    expect(liveWindow(at("2026-12-10"), [])).toEqual({ fallback: true, startsOn: "2026-12-11" });
  });
});
