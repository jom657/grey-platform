/**
 * @jest-environment node
 */
// Final review I5: "Agency settings" opens the chosen agency's page and keeps
// the view on that agency (it never switches the scope to another agency).
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";

const push = jest.fn();
const refresh = jest.fn();
jest.mock("next/navigation", () => ({ useRouter: () => ({ push, refresh }) }));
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
    DropdownMenuTrigger: pass,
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

beforeEach(() => {
  items.length = 0;
  jest.clearAllMocks();
});

it("Agency settings opens the scoped agency's page without changing the scope", () => {
  renderToStaticMarkup(React.createElement(AgencySwitcher, { agencies, current: "a2", canOpenSettings: true }));
  const settings = items.find((i) => text(i.children).includes("Agency settings"));
  expect(settings).toBeDefined();
  settings!.onSelect!();
  expect(push).toHaveBeenCalledWith("/admin/agencies/a2");
  expect(setAgencyScope).not.toHaveBeenCalled();
});

it("is offered for any chosen agency, the house agency included", () => {
  renderToStaticMarkup(React.createElement(AgencySwitcher, { agencies, current: "agency_magnet", canOpenSettings: true }));
  const settings = items.find((i) => text(i.children).includes("Agency settings"));
  settings!.onSelect!();
  expect(push).toHaveBeenCalledWith("/admin/agencies/agency_magnet");
  expect(setAgencyScope).not.toHaveBeenCalled();
});
