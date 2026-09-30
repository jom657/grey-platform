import { checkRevealLimit, __resetRevealLimit } from "@/lib/vault/rate-limit";

beforeEach(() => __resetRevealLimit());

it("allows 20 per hour then blocks, and recovers after the window", () => {
  const t0 = 1_000_000;
  for (let i = 0; i < 20; i++) expect(checkRevealLimit("u", t0 + i).ok).toBe(true);
  const blocked = checkRevealLimit("u", t0 + 30);
  expect(blocked.ok).toBe(false);
  if (!blocked.ok) expect(blocked.retryAfterSec).toBeGreaterThan(3500);
  expect(checkRevealLimit("u", t0 + 3_600_001).ok).toBe(true);
  expect(checkRevealLimit("other", t0).ok).toBe(true);
});
