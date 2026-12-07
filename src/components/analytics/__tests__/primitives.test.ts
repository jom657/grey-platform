/**
 * @jest-environment node
 */
// The shared analytics cards in the agencyseo.ai look: change shown as an arrow + percentage,
// sentence-case labels, a red sparkline under KPI values.
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { DeltaPill, SourceKpiCard } from "../source-primitives";

const delta = (p: { current: number | null; prior: number | null; invertDelta?: boolean }) =>
  renderToStaticMarkup(React.createElement(DeltaPill, p));

it("DeltaPill shows an up trend with one decimal", () => {
  const out = delta({ current: 114, prior: 100 });
  expect(out).toContain("an-trend up");
  expect(out).toContain("14.0%");
});

it("DeltaPill shows a whole number from 100% up", () => {
  expect(delta({ current: 350, prior: 100 })).toContain("250%");
});

it("change caps at 999%", () => {
  expect(delta({ current: 500, prior: 1 })).toContain("+999%+");
  expect(delta({ current: -2000, prior: 100 })).toContain("−999%+");
});

it("DeltaPill inverts for cost metrics", () => {
  expect(delta({ current: 90, prior: 100, invertDelta: true })).toContain("an-trend up");
  expect(delta({ current: 110, prior: 100, invertDelta: true })).toContain("an-trend down");
});

it("DeltaPill shows a dash with no prior", () => {
  const out = delta({ current: 5, prior: null });
  expect(out).toContain("an-trend");
  expect(out).toContain("—");
});

it("SourceKpiCard has no uppercase label and draws a sparkline", () => {
  const out = renderToStaticMarkup(
    React.createElement(SourceKpiCard, { label: "Search clicks", value: "1,284", current: 1284, prior: 1126, spark: [1, 3, 2] })
  );
  expect(out).not.toMatch(/uppercase|tracking-\[/);
  expect(out).toContain("Search clicks");
  expect(out).toContain("<path");
});
