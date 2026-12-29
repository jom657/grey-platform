/**
 * @jest-environment node
 */
// Run now: a problem row (a failed post or scan) can still run; a setup row can't. The server's
// readiness checks refuse a client that really can't run, before the day's run is taken.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { ToolClientRow } from "@/lib/tool-pages/types";

jest.mock("next/link", () => ({ __esModule: true, default: () => null }));
jest.mock("next/navigation", () => ({ useRouter: () => ({ refresh: jest.fn() }) }));

import { ToolClientsTable } from "../ToolClientsTable";

const row = (status: ToolClientRow["status"]): ToolClientRow =>
  ({ clientAccountId: `c-${status}`, businessName: status, status, last: null, next: null, mode: "" }) as ToolClientRow;

const buttonFor = (status: ToolClientRow["status"]) => {
  const html = renderToStaticMarkup(
    createElement(ToolClientsTable, {
      rows: [row(status)],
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

describe("the on/off switch", () => {
  const html = (canWrite: boolean) =>
    renderToStaticMarkup(
      createElement(ToolClientsTable, {
        rows: [row("on"), row("off"), row("setup")],
        canWrite,
        canRunNow: false,
        rowSwitch: { label: "Auto-reply", save: async () => ({ ok: true as const }) },
      }),
    );

  it("shows on every client that is set up", () => {
    expect(html(true).match(/role="switch"/g)).toHaveLength(2);
    expect(html(true)).not.toContain("Auto-reply for setup");
  });

  it("isn't there for a read-only viewer", () => {
    expect(html(false)).not.toContain('role="switch"');
  });
});

it("shows how many clients are on and off", () => {
  const text = renderToStaticMarkup(
    createElement(ToolClientsTable, { rows: [row("on"), row("off")], canWrite: true, canRunNow: false }),
  ).replace(/<[^>]+>/g, "|").replace(/\|+/g, "|");
  expect(text).toContain("All|2|On|1|Off|1|");
  expect(text).not.toContain("Needs setup");
});
