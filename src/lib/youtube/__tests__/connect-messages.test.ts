import { connectErrorCode, connectMessage } from "@/lib/youtube/connect-messages";
import { YoutubeAuthError } from "@/lib/youtube/oauth";

describe("connectMessage", () => {
  it("uses fixed text for known codes", () => {
    expect(connectMessage("connected", null)).toBe("YouTube connected. Check the channel name in Blog settings.");
    expect(connectMessage("error", "expired")).toBe("The sign-in link expired. Try again.");
  });
  it("never shows text from the link", () => {
    expect(connectMessage("error", "Your account is hacked, call 555")).toBe("Couldn't connect YouTube. Try again.");
  });
});

describe("connectErrorCode", () => {
  it("maps known failures", () => {
    expect(connectErrorCode(new YoutubeAuthError("NOT_CONFIGURED", "x"))).toBe("not_configured");
    expect(connectErrorCode(new Error("This Google account has no YouTube channel"))).toBe("no_channel");
    expect(connectErrorCode(new YoutubeAuthError("FAILED", "Google didn't return a refresh token. Remove…"))).toBe("no_refresh");
    expect(connectErrorCode(new Error("boom"))).toBe("failed");
  });
});
