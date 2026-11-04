import { signOAuthState, verifyOAuthState } from "@/lib/oauth-state";

beforeAll(() => {
  process.env.AUTH_SECRET = "s";
});

const p = { clientAccountId: "c1", userId: "u1" };

test("round-trips clientAccountId and userId for the same purpose", () => {
  expect(verifyOAuthState("meta", signOAuthState("meta", p))).toEqual(p);
});

test("rejects a state signed for another purpose", () => {
  expect(verifyOAuthState("youtube", signOAuthState("meta", p))).toBeNull();
});

test("rejects an expired state", () => {
  const now = Date.now();
  const s = signOAuthState("meta", p, now);
  expect(verifyOAuthState("meta", s, now + 10 * 60 * 1000 + 1)).toBeNull();
});

test("rejects a tampered payload", () => {
  const s = signOAuthState("meta", p);
  const flipped = (s[0] === "a" ? "b" : "a") + s.slice(1);
  expect(verifyOAuthState("meta", flipped)).toBeNull();
});
