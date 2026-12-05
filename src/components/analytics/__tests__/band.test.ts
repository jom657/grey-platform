/**
 * @jest-environment node
 */
// The dark band at the top of the analytics panel.
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { AnalyticsBand, initialsOf } from "@/components/analytics/AnalyticsBand";

it("initials", () => {
  expect(initialsOf("Summit Roofing Co.")).toBe("SR");
  expect(initialsOf("acme")).toBe("AC");
  expect(initialsOf("  ")).toBe("?");
});

it("long titles truncate and nothing says Magnet", () => {
  const html = renderToStaticMarkup(
    React.createElement(AnalyticsBand, { title: "x".repeat(200), subtitle: "All 3 clients", tile: { kind: "icon" } })
  );
  expect(html).toContain("truncate");
  expect(html).not.toMatch(/magnet/i);
});

it("initials tile", () => {
  const html = renderToStaticMarkup(
    React.createElement(AnalyticsBand, { title: "Summit Roofing", subtitle: "", tile: { kind: "initials", text: "SR" } })
  );
  expect(html).toContain("an-band-tile initials");
  expect(html).toContain(">SR<");
});
