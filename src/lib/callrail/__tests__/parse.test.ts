import { callIdFromWebhook, parseCall } from "../parse";

// From CallRail's documented call fields. Not yet checked against a live
// response: replace with a saved real payload once a key is available.
const raw = {
  id: "CAL123",
  company_id: "COM123",
  direction: "inbound",
  answered: true,
  voicemail: false,
  customer_name: "Pat Smith",
  customer_phone_number: "+15551234567",
  source: "Google Ads",
  start_time: "2026-11-10T14:05:00.000-05:00",
  recording_player: "https://app.callrail.com/calls/CAL123/recording?access_key=abc",
};

describe("parseCall", () => {
  it("parses a call", () => {
    expect(parseCall(raw)).toEqual({
      id: "CAL123",
      companyId: "COM123",
      direction: "inbound",
      answered: true,
      voicemail: false,
      customerName: "Pat Smith",
      customerPhone: "+15551234567",
      source: "Google Ads",
      startTime: "2026-11-10T14:05:00.000-05:00",
      recordingPlayer: "https://app.callrail.com/calls/CAL123/recording?access_key=abc",
    });
  });

  it("falls back to source_name and treats blanks as missing", () => {
    const p = parseCall({ ...raw, source: "", source_name: "Direct", customer_name: " ", recording_player: null });
    expect(p.source).toBe("Direct");
    expect(p.customerName).toBeNull();
    expect(p.recordingPlayer).toBeNull();
  });

  it("keeps a numeric id as a string", () => {
    expect(parseCall({ ...raw, id: 42 }).id).toBe("42");
  });

  it("throws on a call with no id, company or start time", () => {
    expect(() => parseCall({ id: "x" })).toThrow();
    expect(() => parseCall(null)).toThrow();
  });
});

describe("callIdFromWebhook", () => {
  it("reads the id from resource_id or id", () => {
    expect(callIdFromWebhook({ resource_id: "CAL1", id: "other" })).toBe("CAL1");
    expect(callIdFromWebhook({ id: "CAL2" })).toBe("CAL2");
    expect(callIdFromWebhook({ id: 7 })).toBe("7");
  });

  it("is null with neither", () => {
    expect(callIdFromWebhook({})).toBeNull();
    expect(callIdFromWebhook("nope")).toBeNull();
    expect(callIdFromWebhook(null)).toBeNull();
  });
});
