/**
 * @jest-environment node
 */
// Markup only (no jsdom here): month toggle, date limits, per-share Hide/Show.
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";

jest.mock("@/actions/agency-workspace", () => ({
  addWorkItem: jest.fn(),
  deleteWorkItem: jest.fn(),
  saveClientPlan: jest.fn(),
  setWorkItemHidden: jest.fn(),
}));
jest.mock("sonner", () => ({ toast: { success: jest.fn(), error: jest.fn() } }));
jest.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: jest.fn(), push: jest.fn() }),
  usePathname: () => "/portal/clients/c1",
  useSearchParams: () => new URLSearchParams("window=30d"),
}));

import { ClientWorkPanel } from "../ClientWorkPanel";
import type { WorkDoneItem } from "@/lib/reports/work-done";

const blog = (hidden?: boolean): WorkDoneItem => ({
  day: "2026-11-03",
  kind: "BLOG_POST",
  text: "Blog post: Fix a leak",
  url: null,
  shares: [
    { channel: "Facebook", url: null, refId: "s1" },
    { channel: "LinkedIn", url: null, refId: "s2", hidden: true },
  ],
  ref: { kind: "BLOG_POST", refId: "b1" },
  ...(hidden ? { hidden } : {}),
});

const render = (over: Partial<React.ComponentProps<typeof ClientWorkPanel>> = {}) =>
  renderToStaticMarkup(
    React.createElement(ClientWorkPanel, {
      clientAccountId: "c1",
      month: "2026-11",
      current: "2026-12",
      previous: "2026-11",
      dateRange: { min: "2026-11-01", max: "2026-11-30" },
      items: [blog()],
      manual: [],
      plan: { body: "Plan", updatedAt: "2026-12-01T00:00:00.000Z" },
      readOnly: false,
      ...over,
    }),
  );
const text = (h: string) => h.replace(/<[^>]*>/g, " ").replace(/&#x27;/g, "'").replace(/\s+/g, " ");

it("last month: toggle keeps other params, date field limited to the month, no plan", () => {
  const h = render();
  expect(h).toMatch(/href="\/portal\/clients\/c1\?window=30d"[^>]*>This month</);
  expect(h).toMatch(/<a aria-current="page"[^>]*href="\/portal\/clients\/c1\?window=30d&amp;workMonth=2026-11">Last month</);
  expect(h).toMatch(/type="date"[^>]*min="2026-11-01" max="2026-11-30" value="2026-11-30"/);
  const t = text(h);
  expect(t).toContain("Last month's work");
  expect(t).not.toContain("Coming up");
  expect(t).toContain("Nothing added by hand in November.");
});

it("this month shows the plan", () => {
  const t = text(render({ month: "2026-12", dateRange: { min: "2026-12-01", max: "2026-12-05" }, items: [] }));
  expect(t).toContain("This month's work");
  expect(t).toContain("Coming up");
  expect(t).toContain("No automatic items this month.");
});

it("each share has its own Hide or Show; a hidden post still lists its shares, greyed", () => {
  let t = text(render());
  expect(t).toMatch(/Blog post: Fix a leak Hide Shared on Facebook Hide Shared on LinkedIn Show/);
  const h = render({ items: [blog(true)] });
  t = text(h);
  expect(t).toMatch(/Blog post: Fix a leak Show Shared on Facebook \(hidden with the post\) Hide Shared on LinkedIn Show/);
  expect(h).toMatch(/<p class="text-sm text-muted-foreground ">Shared on Facebook<span/);
});

it("a TASK item shows the Task label and a hide toggle", () => {
  const task: WorkDoneItem = { day: "2026-11-05", kind: "TASK", text: "Fix the footer", url: null, ref: { kind: "TASK", refId: "t1" } };
  const t = text(render({ items: [task] }));
  expect(t).toMatch(/Task Fix the footer Hide/);
});

it("Coming up lists upcoming tasks above the textarea with an Open tasks link", () => {
  const h = render({
    month: "2026-12",
    dateRange: { min: "2026-12-01", max: "2026-12-05" },
    items: [],
    upcoming: [{ id: "t1", title: "Send the audit", dueDate: "2026-12-12" }],
    tasksHref: "/portal/clients/c1?tab=tasks",
  });
  const t = text(h);
  expect(t).toContain("Send the audit");
  expect(t).toContain("Due Dec 12");
  expect(h.indexOf("Send the audit")).toBeLessThan(h.indexOf("<textarea"));
  expect(h).toMatch(/href="\/portal\/clients\/c1\?tab=tasks"[^>]*>Open tasks</);
  expect(text(render({ month: "2026-12", items: [], upcoming: [{ id: "t1", title: "x", dueDate: "2026-12-12" }] }))).not.toContain("Open tasks");
});
