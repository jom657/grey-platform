jest.mock("@/lib/magnet/db", () => ({ magnetQuery: jest.fn() }));

import { buildBuckets, toSeries } from "../trend-queries";
import {
  METRIC_META,
  describeChange,
  shortRange,
  verdictFor,
} from "@/components/project/project-analytics/summary-format";

describe("buildBuckets", () => {
  it("counts back from the exclusive end, oldest first", () => {
    const b = buildBuckets("2026-10-31", 7, 3);
    expect(b).toEqual([
      { start: "2026-10-10", end: "2026-10-17" },
      { start: "2026-10-17", end: "2026-10-24" },
      { start: "2026-10-24", end: "2026-10-31" },
    ]);
  });
});

describe("toSeries", () => {
  it("puts idx 0 last and zero-fills event counts", () => {
    expect(toSeries([{ idx: 0, v: 5, n: 5 }, { idx: 2, v: 1, n: 1 }], 3, true)).toEqual([1, 0, 5]);
  });

  it("leaves empty buckets null for daily tables", () => {
    expect(toSeries([{ idx: 1, v: "40", n: 7 }], 3, false)).toEqual([null, 40, null]);
  });

  it("ignores out-of-range indexes", () => {
    expect(toSeries([{ idx: 5, v: 9, n: 1 }], 2, true)).toEqual([0, 0]);
  });
});

describe("describeChange", () => {
  it("treats a lower position as better", () => {
    const c = describeChange(METRIC_META.position, 8.2, 10, null);
    expect(c).toEqual({ text: "1.8 places higher", tone: "good", arrow: "up" });
  });

  it("calls small moves about the same", () => {
    expect(describeChange(METRIC_META.leads, 101, 100, 1).tone).toBe("flat");
  });

  it("never colors ad spend", () => {
    expect(describeChange(METRIC_META.spend, 200, 100, 100).tone).toBe("flat");
  });

  it("marks a drop in leads as bad", () => {
    expect(describeChange(METRIC_META.leads, 5, 10, -50)).toEqual({
      text: "−50%",
      tone: "bad",
      arrow: "down",
    });
  });

  it("handles a first period with no earlier volume", () => {
    expect(describeChange(METRIC_META.calls, 3, 0, null).text).toBe("New this period");
  });
});

describe("verdictFor / shortRange", () => {
  it("maps tiers to plain words", () => {
    expect(verdictFor("growing", 7).title).toBe("Better than the previous 7 days");
    expect(verdictFor("critical", 30).tone).toBe("bad");
    expect(verdictFor("no-data", 7).title).toBe("Not enough data yet to compare");
  });

  it("shortens same-month ranges", () => {
    expect(shortRange("2026-10-24", "2026-10-30")).toBe("Oct 24 – 30");
    expect(shortRange("2026-09-30", "2026-10-06")).toBe("Sep 30 – Oct 6");
  });
});
