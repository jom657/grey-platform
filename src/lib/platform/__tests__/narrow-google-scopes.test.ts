/**
 * @jest-environment node
 */
// Google sign-ins ask for no restricted scope, so verification needs no CASA
// assessment (Jom, 2026-12-03): Drive is drive.file, Gmail is send-only. Checked
// for the agency sign-in (every agency, Magnet included) and the grey account.
jest.mock("@/lib/prisma", () => ({ __esModule: true, default: {} }));
jest.mock("@/lib/notifications/discord", () => ({ notifyDiscord: jest.fn() }));

import { buildAgencyGoogleAuthUrl } from "@/lib/agencies/google-oauth";
import { PLATFORM_GOOGLE_SCOPES, buildPlatformGoogleAuthUrl } from "@/lib/platform/google";

const DRIVE_FULL = "https://www.googleapis.com/auth/drive";
const DRIVE_FILE = "https://www.googleapis.com/auth/drive.file";
const GMAIL_SEND = "https://www.googleapis.com/auth/gmail.send";
const GMAIL_READ = "https://www.googleapis.com/auth/gmail.readonly";
const ENV = { ...process.env };

const scopeOf = (url: string) => new URL(url).searchParams.get("scope")!.split(" ");

beforeEach(() => {
  process.env.PLATFORM_GOOGLE_CLIENT_ID = "plat-id";
  process.env.PLATFORM_GOOGLE_CLIENT_SECRET = "plat-secret";
  process.env.NEXT_PUBLIC_APP_URL = "https://app.test";
});
afterAll(() => {
  process.env = ENV;
});

describe("agency Google sign-in scopes", () => {
  it("Gmail asks to send only (openid, email, gmail.send), never gmail.readonly", () => {
    expect(scopeOf(buildAgencyGoogleAuthUrl("GOOGLE_GMAIL", "st"))).toEqual(["openid", "email", GMAIL_SEND]);
  });

  it("Drive asks for drive.file only, never full drive", () => {
    const drive = scopeOf(buildAgencyGoogleAuthUrl("GOOGLE_DRIVE", "st"));
    expect(drive).toEqual(["openid", "email", DRIVE_FILE]);
    expect(drive).not.toContain(DRIVE_FULL);
  });
});

describe("grey account scopes", () => {
  it("drive.file and gmail.send, no restricted scope", () => {
    expect(PLATFORM_GOOGLE_SCOPES).toEqual(expect.arrayContaining(["openid", "email", GMAIL_SEND, DRIVE_FILE]));
    expect(PLATFORM_GOOGLE_SCOPES).not.toContain(DRIVE_FULL);
    expect(PLATFORM_GOOGLE_SCOPES).not.toContain(GMAIL_READ);
    const asked = scopeOf(buildPlatformGoogleAuthUrl("st"));
    expect(asked).toContain(DRIVE_FILE);
    expect(asked).not.toContain(DRIVE_FULL);
    expect(asked).not.toContain(GMAIL_READ);
  });
});
