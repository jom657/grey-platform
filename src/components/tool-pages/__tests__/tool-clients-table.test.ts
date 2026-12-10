/**
 * @jest-environment node
 */
// Run now: a problem row (a failed post or scan) can still run; a setup row can't. The server's
// readiness checks refuse a client that really can't run, before the day's run is taken.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { ToolClientRow } from "@/lib/tool-pages/types";

jest.mock("next/link", () => ({ __esModule: true, default: () => null }));

import { ToolClientsTable } from "../ToolClientsTable";

const row = (status: ToolClientRow["status"]): ToolClientRow =>
  ({ clientAccountId: `c-${status}`, businessName: status, status, last: null, next: null, mode: "" }) as ToolClientRow;

const buttonFor = (status: ToolClientRow["status"]) => {
  const html = renderToStaticMarkup(
    createElement(ToolClientsTable, {
      rows: [row(status)],
      paged: { page: 1, pages: 1, total: 1 },
      canWrite: true,
      canRunNow: true,
      onRunNow: () => {},
    }),
  );
  const m = html.match(/<button[^>]*>Run now<\/button>/);
  expect(m).not.toBeNull();
  return m![0];
};

it.each(["problem", "on", "off"] as const)("a %s row can press Run now", (status) => {
  expect(buttonFor(status)).not.toMatch(/ disabled=""/);
});

it("a setup row can't press Run now", () => {
  expect(buttonFor("setup")).toMatch(/ disabled=""/);
});
