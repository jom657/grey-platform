import {
  assertOutboundAllowed,
  getOutboundMode,
  OutboundBlockedError,
  shouldStartBackgroundJobs,
} from "@/lib/platform/outbound";

const ORIGINAL = { mode: process.env.OUTBOUND_MODE, allow: process.env.OUTBOUND_TEST_ALLOWLIST };

function setMode(mode: string | undefined, allow?: string) {
  if (mode === undefined) delete process.env.OUTBOUND_MODE;
  else process.env.OUTBOUND_MODE = mode;
  if (allow === undefined) delete process.env.OUTBOUND_TEST_ALLOWLIST;
  else process.env.OUTBOUND_TEST_ALLOWLIST = allow;
}

afterAll(() => setMode(ORIGINAL.mode, ORIGINAL.allow));

describe("getOutboundMode", () => {
  it("is off when unset", () => {
    setMode(undefined);
    expect(getOutboundMode()).toBe("off");
  });

  it.each(["LIVE ", "Live", "on", "true", "", "prod"])("is off for junk value %p", (v) => {
    setMode(v);
    expect(getOutboundMode()).toBe("off");
  });

  it("reads exact test and live", () => {
    setMode("test");
    expect(getOutboundMode()).toBe("test");
    setMode("live");
    expect(getOutboundMode()).toBe("live");
  });
});

describe("assertOutboundAllowed", () => {
  it("refuses everything in off", () => {
    setMode("off");
    expect(() => assertOutboundAllowed("email", "a@b.com")).toThrow(OutboundBlockedError);
  });

  it("carries the channel on the error", () => {
    setMode(undefined);
    try {
      assertOutboundAllowed("whatsapp", "120363@g.us");
      throw new Error("did not throw");
    } catch (e) {
      expect(e).toBeInstanceOf(OutboundBlockedError);
      expect((e as OutboundBlockedError).channel).toBe("whatsapp");
    }
  });

  it("allows only allowlisted targets in test, case-insensitively", () => {
    setMode("test", " Team@Example.com , 120363@g.us ");
    expect(() => assertOutboundAllowed("email", "team@example.com")).not.toThrow();
    expect(() => assertOutboundAllowed("email", "TEAM@EXAMPLE.COM")).not.toThrow();
    expect(() => assertOutboundAllowed("whatsapp", "120363@g.us")).not.toThrow();
    expect(() => assertOutboundAllowed("email", "client@realbusiness.com")).toThrow(OutboundBlockedError);
  });

  it("refuses an empty target in test even with an empty allowlist entry", () => {
    setMode("test", "a@b.com,,");
    expect(() => assertOutboundAllowed("email", "")).toThrow(OutboundBlockedError);
  });

  it("allows everything in live", () => {
    setMode("live");
    expect(() => assertOutboundAllowed("gbp", "locations/123")).not.toThrow();
  });
});

describe("outboundAllowed (soft check for fire-and-forget paths)", () => {
  it("returns false in off and true in live, without throwing", async () => {
    const { outboundAllowed } = await import("@/lib/platform/outbound");
    setMode("off");
    expect(outboundAllowed("drive", "folder-1")).toBe(false);
    setMode("live");
    expect(outboundAllowed("drive", "folder-1")).toBe(true);
  });

  it("knows the billing channel", () => {
    setMode("off");
    expect(() => assertOutboundAllowed("billing", "cus_123")).toThrow(OutboundBlockedError);
  });
});

describe("shouldStartBackgroundJobs", () => {
  it("is true only in live (test mode is for manual sends to the allowlist)", () => {
    setMode(undefined);
    expect(shouldStartBackgroundJobs()).toBe(false);
    setMode("test");
    expect(shouldStartBackgroundJobs()).toBe(false);
    setMode("live");
    expect(shouldStartBackgroundJobs()).toBe(true);
  });
});
