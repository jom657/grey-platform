/**
 * @jest-environment node
 */
// Markup only (no jsdom here): labels, start date default, read-only.
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";

jest.mock("@/actions/agency-workspace", () => ({ saveClientGoals: jest.fn() }));
jest.mock("sonner", () => ({ toast: { success: jest.fn(), error: jest.fn() } }));
jest.mock("next/navigation", () => ({ useRouter: () => ({ refresh: jest.fn(), push: jest.fn() }) }));

import { ClientGoalsCard } from "../ClientGoalsCard";

const goals = {
  goal: "Double leads",
  strategy: "Local SEO",
  roadmap90: "Fix basics",
  roadmap3to6: null,
  roadmap7to9: null,
  roadmap12: null,
  startedOn: "2026-10-01",
};

const render = (over: Partial<React.ComponentProps<typeof ClientGoalsCard>> = {}) =>
  renderToStaticMarkup(
    React.createElement(ClientGoalsCard, { clientAccountId: "c1", goals, defaultStartedOn: "2026-09-15", readOnly: false, ...over }),
  );
const text = (h: string) => h.replace(/<[^>]*>/g, " ").replace(/&#x27;/g, "'").replace(/\s+/g, " ");

it("renders every field label and the card title", () => {
  const t = text(render());
  for (const l of ["Goals and strategy", "Goal", "How we'll get there", "First 90 days", "Months 3 to 6", "Months 7 to 9", "Month 12 and on", "Plan started on", "Save goals"]) {
    expect(t).toContain(l);
  }
  expect(t).toContain("Your client sees this on their report.");
});

it("start date shows the saved date, else the default", () => {
  expect(render()).toMatch(/type="date"[^>]*value="2026-10-01"/);
  expect(render({ goals: null })).toMatch(/type="date"[^>]*value="2026-09-15"/);
  expect(render({ goals: { ...goals, startedOn: null } })).toMatch(/value="2026-09-15"/);
});

it("readOnly disables every input and the save button", () => {
  const h = render({ readOnly: true });
  const controls = h.match(/<(input|textarea|button)\b[^>]*>/g) ?? [];
  expect(controls.length).toBe(8);
  for (const c of controls) expect(c).toContain(" disabled=\"\"");
  expect((render().match(/<(input|textarea|button)\b[^>]* disabled=""/g) ?? []).length).toBe(0);
});
