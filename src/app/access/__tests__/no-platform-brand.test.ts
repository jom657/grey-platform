// The client's access page (/access/<token>) shows only the agency: no platform or Magnet name,
// no platform address, no brand red. Every target kind and every public state is rendered.
import { renderToStaticMarkup } from "react-dom/server";
import { createElement } from "react";

jest.mock("@/actions/client-access-public", () => ({
  checkAccessNow: jest.fn(),
  skipAccessItem: jest.fn(),
  submitAdsId: jest.fn(),
  submitWordPressAccess: jest.fn(),
}));

import { AccessPage } from "@/components/client-access/AccessPage";
import { AccessRow } from "@/components/client-access/AccessRow";
import { AccessNotActive } from "@/components/client-access/AccessNotActive";
import { toPublicItems, type PublicAccessPage } from "@/lib/client-access/public";
import type { AccessItemView } from "@/lib/client-access/items";
import type { AccessTarget } from "@/lib/client-access/types";

process.env.PLATFORM_NAME ??= "Platform Test Name";
const BANNED = /reporting ceo|reporting\.ceo|agency seo|magnet|info@team\.marketing/i;
const PLATFORM = process.env.PLATFORM_NAME!.toLowerCase();

const targets: AccessTarget[] = [
  { item: "GBP", kind: "email", email: "reports@acme.com", agencyLoginId: "L" },
  { item: "GSC", kind: "email", email: "reports@acme.com", agencyLoginId: "L" },
  { item: "GA", kind: "email", email: "reports@acme.com", agencyLoginId: "L" },
  { item: "ADS", kind: "email", email: "reports@acme.com", agencyLoginId: "L" },
  { item: "ADS", kind: "manager", managerCustomerId: "1234567890" },
  { item: "WORDPRESS", kind: "email", email: "hello@acme.com" },
  { item: "GSC", kind: "waiting", agencyReason: "Connect your Google reporting login" },
];
const states: AccessItemView["state"][] = ["WAITING", "DONE", "NEEDS_PICK", "INVITE_PENDING", "PROBLEM", "SKIPPED"];

const view = (target: AccessTarget, state: AccessItemView["state"], extra: Partial<AccessItemView> = {}): AccessItemView => ({
  item: target.item,
  state,
  detail: "agency-only detail",
  target,
  doneAt: null,
  skippedByClient: false,
  adsCustomerId: null,
  ...extra,
});

const html = (el: React.ReactElement) => renderToStaticMarkup(el);
const text = (h: string) => h.replace(/<[^>]*>/g, " ").replace(/&#x27;/g, "'").replace(/&amp;/g, "&").replace(/\s+/g, " ");
const clean = (h: string) => {
  expect(h).not.toMatch(BANNED);
  expect(h.toLowerCase()).not.toContain(PLATFORM);
  expect(h).not.toMatch(/#F40300|#A80000|bg-primary|text-primary|ring-primary|border-primary/i);
  expect(h).not.toContain("agency-only detail");
};

const page = (items: AccessItemView[]): PublicAccessPage => ({
  ok: true,
  agency: { name: "Acme Marketing", logoUrl: null, accent: "#0f6e6a" },
  businessName: "Joe's Plumbing",
  items: toPublicItems(items),
});

describe("access page shows no platform brand", () => {
  it("whole page: header, title, progress, agency accent", () => {
    const h = html(createElement(AccessPage, { token: "t", page: page(targets.slice(0, 6).map((t, i) => view(t, i === 0 ? "DONE" : "WAITING"))) }));
    clean(h);
    const t = text(h);
    expect(t).toContain("Acme Marketing");
    expect(t).toContain("Give Acme Marketing access");
    expect(t).toContain("Joe's Plumbing · 1 of 6 done");
    expect(h).toContain("client-surface");
    expect(h).toContain("--client-accent:#0f6e6a");
  });

  it.each(targets.flatMap((t) => states.map((s) => [`${t.item}/${t.kind}/${s}`, t, s] as const)))(
    "open row %s",
    (_name, target, state) => {
      const [item] = toPublicItems([view(target, state, { adsCustomerId: target.kind === "manager" ? "5556667777" : null })]);
      const h = html(createElement(AccessRow, { token: "t", item, open: true, onToggle: () => {}, onItems: () => {} }));
      clean(h);
      expect(text(h)).toContain(item.title);
    },
  );

  it("all set", () => {
    const h = html(createElement(AccessPage, { token: "t", page: page([view(targets[0], "DONE"), view(targets[1], "SKIPPED")]) }));
    clean(h);
    expect(text(h)).toContain("All set. Thank you!");
  });

  it("not active shows no agency or client", () => {
    const h = html(createElement(AccessNotActive));
    clean(h);
    expect(text(h)).toContain("This link is no longer active.");
  });
});
