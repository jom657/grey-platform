/**
 * @jest-environment node
 *
 * E2 review: /client-login is branded only from a token we signed for that
 * agency and that address. Spoofed, tampered or borrowed tokens are ignored.
 */
import { signBrandToken, verifyBrandToken } from "../brand-link";

const ENV = { ...process.env };
beforeEach(() => {
  process.env = { ...ENV, AUTH_SECRET: "E2_test_secret" };
});
afterAll(() => {
  process.env = ENV;
});

const EMAIL = "owner@bravo-client.test";

it("a valid token gives back its agency, for the address it was signed for (any case)", () => {
  const t = signBrandToken("E2_agency_bravo", EMAIL)!;
  expect(verifyBrandToken(t, EMAIL)).toBe("E2_agency_bravo");
  expect(verifyBrandToken(t, "Owner@Bravo-Client.test")).toBe("E2_agency_bravo");
});

it("a spoofed bare agency id is ignored", () => {
  expect(verifyBrandToken("agency_magnet", EMAIL)).toBeNull();
  expect(verifyBrandToken("agency_magnet.", EMAIL)).toBeNull();
  expect(verifyBrandToken("agency_magnet.not-a-mac", EMAIL)).toBeNull();
});

it("a tampered token is ignored: another agency id on a valid mac, or an edited mac", () => {
  const t = signBrandToken("E2_agency_bravo", EMAIL)!;
  const mac = t.slice(t.lastIndexOf(".") + 1);
  expect(verifyBrandToken(`agency_magnet.${mac}`, EMAIL)).toBeNull();
  const flipped = mac.slice(0, -1) + (mac.endsWith("A") ? "B" : "A");
  expect(verifyBrandToken(`E2_agency_bravo.${flipped}`, EMAIL)).toBeNull();
});

it("a token borrowed for another address is ignored", () => {
  const t = signBrandToken("E2_agency_bravo", EMAIL)!;
  expect(verifyBrandToken(t, "someone@else.test")).toBeNull();
  expect(verifyBrandToken(t, null)).toBeNull();
});

it("no AUTH_SECRET: nothing is signed and nothing verifies", () => {
  const t = signBrandToken("E2_agency_bravo", EMAIL)!;
  delete process.env.AUTH_SECRET;
  expect(signBrandToken("E2_agency_bravo", EMAIL)).toBeNull();
  expect(verifyBrandToken(t, EMAIL)).toBeNull();
});
