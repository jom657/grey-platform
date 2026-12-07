/**
 * @jest-environment node
 */
// The comparison words in the monthly report email: "the month before" for a whole calendar month,
// "the period before" for a custom period. @react-email/components doesn't resolve in this worktree.
/* eslint-disable @typescript-eslint/no-require-imports, react/display-name */
jest.mock("@react-email/components", () => {
  const React = require("react");
  const el = (tag: string) => ({ children, href, alt }: { children?: unknown; href?: string; alt?: string }) => React.createElement(tag, { href, alt }, children);
  return { Body: el("div"), Container: el("div"), Head: el("div"), Hr: el("hr"), Html: el("div"), Img: el("img"), Link: el("a"), Preview: el("div"), Section: el("div"), Text: el("p"), Button: el("a") };
}, { virtual: true });

import { renderToStaticMarkup } from "react-dom/server";
import { MonthlyReportEmail, monthlyReportText } from "../monthly-report";

const props = {
  brand: { name: "Bright Agency", logoUrl: null },
  month: "2026-11",
  verdict: "More people called you.",
  headline: [{ label: "Calls", value: 22, prev: 18 }],
  work: [],
  url: "https://app.test/r/abc",
};
const text = (h: string) => h.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ");

describe("monthly report email comparison copy", () => {
  it("a whole calendar month (the default) says the month before", () => {
    expect(text(renderToStaticMarkup(MonthlyReportEmail(props)))).toContain("(18 the month before)");
    expect(monthlyReportText(props)).toContain("Calls: 22 (18 the month before)");
    expect(monthlyReportText({ ...props, wholeMonth: true })).toContain("the month before");
  });

  it("a custom period says the period before", () => {
    const custom = { ...props, wholeMonth: false };
    const h = text(renderToStaticMarkup(MonthlyReportEmail(custom)));
    expect(h).toContain("(18 the period before)");
    expect(h).not.toContain("the month before");
    expect(monthlyReportText(custom)).toContain("Calls: 22 (18 the period before)");
    expect(monthlyReportText(custom)).not.toContain("the month before");
  });
});
