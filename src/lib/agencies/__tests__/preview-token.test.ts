// The signed "preview as agency" cookie: HMAC (AUTH_SECRET) of {agencyId,
// adminUserId, exp}. Tampered, expired or foreign-secret values verify to null.
import { PREVIEW_TTL_SECONDS, signPreviewToken, verifyPreviewToken } from "@/lib/agencies/preview-token";

const NOW = 1_800_000_000_000;

beforeEach(() => {
  process.env.AUTH_SECRET = "test-secret";
});

it("round-trips agency, admin and a 60-minute expiry", () => {
  const t = signPreviewToken({ agencyId: "agA", adminUserId: "admin1" }, NOW)!;
  expect(PREVIEW_TTL_SECONDS).toBe(60 * 60);
  expect(verifyPreviewToken(t, { now: NOW })).toEqual({ agencyId: "agA", adminUserId: "admin1", exp: NOW + 3_600_000 });
});

it("rejects a token whose payload was edited (another agency)", () => {
  const t = signPreviewToken({ agencyId: "agA", adminUserId: "admin1" }, NOW)!;
  const [, sig] = t.split(".");
  const forged = Buffer.from(JSON.stringify({ a: "agB", u: "admin1", exp: NOW + 3_600_000 })).toString("base64url");
  expect(verifyPreviewToken(`${forged}.${sig}`, { now: NOW })).toBeNull();
});

it("rejects a token with an edited signature, garbage, or nothing", () => {
  const t = signPreviewToken({ agencyId: "agA", adminUserId: "admin1" }, NOW)!;
  expect(verifyPreviewToken(`${t}x`, { now: NOW })).toBeNull();
  expect(verifyPreviewToken("not-a-token", { now: NOW })).toBeNull();
  expect(verifyPreviewToken("", { now: NOW })).toBeNull();
  expect(verifyPreviewToken(undefined, { now: NOW })).toBeNull();
});

it("rejects an expired token, unless the caller only needs to log the stop", () => {
  const t = signPreviewToken({ agencyId: "agA", adminUserId: "admin1" }, NOW)!;
  const later = NOW + 3_600_001;
  expect(verifyPreviewToken(t, { now: later })).toBeNull();
  expect(verifyPreviewToken(t, { now: later, allowExpired: true })).toMatchObject({ agencyId: "agA" });
});

it("rejects a token signed with another secret, and signs nothing without one", () => {
  const t = signPreviewToken({ agencyId: "agA", adminUserId: "admin1" }, NOW)!;
  process.env.AUTH_SECRET = "other-secret";
  expect(verifyPreviewToken(t, { now: NOW })).toBeNull();
  delete process.env.AUTH_SECRET;
  expect(signPreviewToken({ agencyId: "agA", adminUserId: "admin1" }, NOW)).toBeNull();
  expect(verifyPreviewToken(t, { now: NOW })).toBeNull();
});
