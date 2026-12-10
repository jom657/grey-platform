/**
 * @jest-environment node
 */
// LSA tab: the stored numbers only. The live Google Local Services panel is gone (Jom, 2026-12-09).
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { LsaView } from "@/components/analytics/source-views/LsaView";
import { SOURCE_BY_ID } from "@/components/analytics/source-registry";
import type { LsaSection } from "@/lib/analytics/detailed-types";

const data = {
  customerIds: ["1234567890"],
  summary: { total: 12, charged: 9, notCharged: 3 },
  priorSummary: null,
  daily: [],
  dailyPrior: [],
  byType: [],
  byStatus: [],
  byCreditState: null,
  byService: [],
  recentMessages: [],
} as unknown as LsaSection;

it("shows no live API panel, even with LSA accounts", () => {
  const html = renderToStaticMarkup(React.createElement(LsaView, { data, meta: SOURCE_BY_ID.lsa }));
  expect(html).not.toContain("Live API metrics");
  expect(html).toContain("Leads");
});
