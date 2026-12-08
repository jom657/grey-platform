/**
 * @jest-environment node
 */
// Choosing an agency opens its portal; "All agencies" leaves the portal for the list.
import React from "react";
jest.mock("react", () => {
  const actual = jest.requireActual("react");
  return { ...actual, useTransition: () => [false, (fn: () => unknown) => { void fn(); }] };
});
import { renderToStaticMarkup } from "react-dom/server";

const push = jest.fn();
let pathname = "/analytics";
const refresh = jest.fn();
jest.mock("next/navigation", () => ({ useRouter: () => ({ push, refresh }), usePathname: () => pathname }));
const setAgencyScope = jest.fn(async () => {});
jest.mock("@/actions/agencies", () => ({ setAgencyScope: (...a: unknown[]) => setAgencyScope(...(a as [])) }));

type ItemProps = { onSelect?: () => void; children?: React.ReactNode };
const items: ItemProps[] = [];
jest.mock("@/components/ui/dropdown-menu", () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const R = require("react") as typeof React;
  const pass = ({ children }: { children?: React.ReactNode }) => R.createElement(R.Fragment, null, children);
  return {
    DropdownMenu: pass,
    DropdownMenuContent: pass,
    DropdownMenuTrigger: ({ children, className }: { children?: React.ReactNode; className?: string }) =>
      R.createElement("button", { className }, children),
    DropdownMenuSeparator: () => null,
    DropdownMenuItem: (props: ItemProps) => {
      items.push(props);
      return R.createElement("div", null, props.children);
    },
  };
});

import { AgencySwitcher } from "../AgencySwitcher";

const agencies = [
  { id: "agency_magnet", name: "House Agency" },
  { id: "a2", name: "Agency SEO" },
];
const text = (n: React.ReactNode): string => renderToStaticMarkup(React.createElement(React.Fragment, null, n));
const flush = () => new Promise((r) => setTimeout(r, 0));

beforeEach(() => {
  items.length = 0;
  pathname = "/analytics";
  jest.clearAllMocks();
});

async function pick(label: string, current: string | null) {
  renderToStaticMarkup(React.createElement(AgencySwitcher, { agencies, current }));
  const item = items.find((i) => text(i.children).includes(label));
  expect(item).toBeDefined();
  item!.onSelect!();
  await flush();
}

it("has no Agency settings item any more", () => {
  renderToStaticMarkup(React.createElement(AgencySwitcher, { agencies, current: "a2" }));
  expect(items.some((i) => text(i.children).includes("Agency settings"))).toBe(false);
});

it("choosing an agency sets the scope then opens /portal", async () => {
  await pick("Agency SEO", null);
  expect(setAgencyScope).toHaveBeenCalledWith("a2");
  expect(push).toHaveBeenCalledWith("/portal");
});

it("All agencies on a portal page goes to /admin/agencies", async () => {
  pathname = "/portal/analytics";
  await pick("All agencies", "a2");
  expect(setAgencyScope).toHaveBeenCalledWith(null);
  expect(push).toHaveBeenCalledWith("/admin/agencies");
  expect(refresh).not.toHaveBeenCalled();
});

it("All agencies elsewhere just refreshes", async () => {
  await pick("All agencies", "a2");
  expect(setAgencyScope).toHaveBeenCalledWith(null);
  expect(refresh).toHaveBeenCalled();
  expect(push).not.toHaveBeenCalled();
});

it("the bar variant uses page tokens (readable on the portal team bar); the sidebar keeps sidebar tokens", () => {
  const bar = renderToStaticMarkup(React.createElement(AgencySwitcher, { agencies, current: "a2", variant: "bar" }));
  expect(bar).toContain("border-border");
  expect(bar).toContain("text-foreground");
  expect(bar).toContain("text-muted-foreground");
  expect(bar).toContain("hover:bg-foreground/5");
  expect(bar).not.toContain("sidebar-");
  // No agency picked: a picked one swaps the sidebar border for the primary one.
  const side = renderToStaticMarkup(React.createElement(AgencySwitcher, { agencies, current: null }));
  expect(side).toContain("border-sidebar-border");
  expect(side).toContain("text-sidebar-foreground/90");
});
