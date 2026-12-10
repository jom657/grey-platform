/**
 * @jest-environment node
 */
// An empty tab shows the shell's default text, or the page's own text per tab, plus the page's hint.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

jest.mock("next/link", () => ({ __esModule: true, default: () => null }));

import { ToolPageShell } from "../ToolPageShell";

const counts = { review: 0, clients: 0, history: 0 };
type ShellProps = Parameters<typeof ToolPageShell>[0];
const render = (props: Partial<Omit<ShellProps, "children">>) =>
  renderToStaticMarkup(createElement(ToolPageShell, { title: "SEO Fixes", tab: "history", counts, ...props } as ShellProps, null));

it("an empty History tab shows the default text without an override", () => {
  expect(render({})).toContain("Nothing published yet.");
});

it("a page can replace one tab's empty text and add a hint", () => {
  const html = render({ emptyText: { history: "No fixes done or skipped yet." }, emptyHint: "Not yet." });
  expect(html).toContain("No fixes done or skipped yet.");
  expect(html).not.toContain("Nothing published yet.");
  expect(html).toContain("Not yet.");
  expect(render({ tab: "review", emptyText: { history: "No fixes done or skipped yet." } })).toContain("Nothing waiting for review.");
});
