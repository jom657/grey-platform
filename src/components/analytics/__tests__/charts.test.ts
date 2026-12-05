/**
 * @jest-environment node
 */
// MiniArea: the small red sparkline under each analytics number.
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MiniArea } from "../charts";

const html = (values: number[]) => renderToStaticMarkup(React.createElement(MiniArea, { values }));

it("MiniArea draws nothing for fewer than two points", () => {
  expect(html([5])).toBe("");
  expect(html([])).toBe("");
});

it("MiniArea draws nothing for an all-zero series", () => {
  expect(html([0, 0, 0])).toBe("");
});

it("MiniArea draws a path with no NaN", () => {
  const out = html([1, 2, 3, 2]);
  expect(out).toContain("<path");
  expect(out).not.toContain("NaN");
});

it("MiniArea handles a flat non-zero series", () => {
  const out = html([4, 4, 4]);
  expect(out).toContain("<path");
  expect(out).not.toContain("NaN");
});
