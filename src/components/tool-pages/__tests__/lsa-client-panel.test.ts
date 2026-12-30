/**
 * @jest-environment node
 */
// The opened row says what is missing (and only then), shows the replies in order, and links the leads.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

jest.mock("next/link", () => ({
  __esModule: true,
  default: (p: { href: string; children: unknown }) => jest.requireActual("react").createElement("a", { href: p.href }, p.children),
}));
jest.mock("next/navigation", () => ({ useRouter: () => ({ refresh: jest.fn() }) }));

import type { LsaClientInsight } from "@/lib/tool-pages/lsa-insights";
import { LsaActivity } from "../lsa/LsaActivity";
import { delayText, LsaClientPanel } from "../lsa/LsaClientPanel";

const insight = (over: Partial<LsaClientInsight> = {}): LsaClientInsight => ({
  setup: { login: true, link: null, settings: true },
  leads: 1,
  waiting: 0,
  replyMinutes: null,
  flow: { initial: "First reply", afterHours: null, noPhone: null, followups: [{ delayMinutes: 60, template: "Second reply" }] },
  recent: [{ id: "L1", title: "Drain repair", kind: "message", at: "2026-12-29T10:00:00.000Z", waiting: true }],
  ...over,
});
const render = (i: LsaClientInsight, canWrite = true) =>
  renderToStaticMarkup(createElement(LsaClientPanel, { id: "111", status: "off", insight: i, canWrite, onSettings: () => {} }));

it("a client that is set up shows its replies in order and no setup steps", () => {
  const html = render(insight());
  expect(html).not.toContain("before replies can go out");
  expect(html.indexOf("First reply")).toBeLessThan(html.indexOf("Second reply"));
  expect(html).toContain("1 hour later");
  expect(html).toContain('href="/portal/tools/lsa/111/leads/L1"');
});

it("names each missing step, with its action only for someone who can change it", () => {
  const i = insight({ setup: { login: false, link: false, settings: false }, flow: null });
  expect(render(i)).toContain("3 steps left before replies can go out");
  expect(render(i)).toContain('href="/portal/settings?tab=accounts"');
  expect(render(i, false)).toContain("Connect a Google Ads login");
  expect(render(i, false)).not.toContain('href="/portal/settings?tab=accounts"');
});

it("the chart is left out when there were no leads", () => {
  const day = { day: "2026-12-30", message: 0, call: 0, other: 0 };
  const chart = (d: typeof day) => renderToStaticMarkup(createElement(LsaActivity, { days: [d], waiting: 0 }));
  expect(chart(day)).toBe("");
  expect(chart({ ...day, call: 1 })).toContain("1 lead in the last 30 days");
});

it("delayText", () => {
  expect([0.2, 1, 59, 60, 90, 1440, 4320].map(delayText)).toEqual(["1 minute", "1 minute", "59 minutes", "1 hour", "1.5 hours", "1 day", "3 days"]);
});
