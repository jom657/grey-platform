jest.mock("@/actions/onboarding-links", () => ({ findMatchingAccounts: jest.fn(), linkMatchingAccounts: jest.fn() }));
jest.mock("next/navigation", () => ({ useRouter: () => ({ refresh: jest.fn() }) }));

import { linkNotes, linkRunSummary } from "../LinkMatchingAccounts";

it("says how many accounts were linked", () => {
  expect(linkRunSummary({ linked: 12, failed: [], skipped: 0 })).toEqual({ text: "Linked 12 accounts.", ok: true });
  expect(linkRunSummary({ linked: 1, failed: [], skipped: 0 }).text).toBe("Linked 1 account.");
});

it("names the clients that failed and the ones that no longer matched", () => {
  const r = linkRunSummary({
    linked: 2,
    failed: [1, 2, 3, 4].map((n) => ({ name: `Client ${n}`, error: "That id is on another client" })),
    skipped: 1,
  });
  expect(r.ok).toBe(false);
  expect(r.text).toBe(
    "Linked 2 accounts. Couldn't link 4 (Client 1, Client 2, Client 3 and 1 more): That id is on another client. 1 no longer matched and was left alone.",
  );
});

it("explains who was left out", () => {
  expect(linkNotes({ sharedSite: 0, noLogin: 0, errors: [] })).toEqual([]);
  const notes = linkNotes({ sharedSite: 3, noLogin: 1, errors: ["Search Console sites 403: API off"] });
  expect(notes).toHaveLength(3);
  expect(notes[0]).toContain("3 clients are left out");
  expect(notes[1]).toBe("1 client has no working Google login to look with.");
  expect(notes[2]).toBe("Google couldn't list some accounts: Search Console sites 403: API off");
});
