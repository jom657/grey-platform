import { LOCATE_HOURLY_CAP, resetLocateLimitForTests, takeLocateSlot } from "../locate-limit";

const t0 = Date.parse("2026-12-07T12:00:00Z");
const MIN = 60_000;

beforeEach(() => resetLocateLimitForTests());

it("allows the cap per client per rolling hour, then refuses with the wait", () => {
  for (let i = 0; i < LOCATE_HOURLY_CAP; i++) expect(takeLocateSlot("c1", t0 + i * MIN)).toBeNull();
  expect(takeLocateSlot("c1", t0 + 30 * MIN)).toBe("Too many business searches for this client. Try again in 30 min.");
  // Another client has its own bucket.
  expect(takeLocateSlot("c2", t0 + 30 * MIN)).toBeNull();
});

it("a refused try doesn't use a slot, and the oldest frees up after an hour", () => {
  for (let i = 0; i < LOCATE_HOURLY_CAP; i++) takeLocateSlot("c1", t0);
  expect(takeLocateSlot("c1", t0 + 59 * MIN)).toMatch(/Try again in 1 min/);
  expect(takeLocateSlot("c1", t0 + 60 * MIN + 1)).toBeNull();
});
