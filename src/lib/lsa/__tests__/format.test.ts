import {
  humanizeService,
  truncatePreview,
  formatNotification,
} from "@/lib/lsa/format";

describe("humanizeService", () => {
  it("strips prefixes and title-cases", () => {
    expect(humanizeService("job_type_id_garage_door_repair")).toBe(
      "Garage door repair"
    );
  });
  it("returns null for empty", () => {
    expect(humanizeService(null)).toBeNull();
  });
});

describe("truncatePreview", () => {
  it("passes short text through", () => {
    expect(truncatePreview("hello")).toBe("hello");
  });
  it("truncates long text with an ellipsis", () => {
    const s = "a".repeat(200);
    const out = truncatePreview(s, 140);
    expect(out.length).toBe(141); // 140 + ellipsis char
    expect(out.endsWith("…")).toBe(true);
  });
  it("returns empty string for null", () => {
    expect(truncatePreview(null)).toBe("");
  });
  it("cuts at a word boundary, not mid-word", () => {
    const s = "Hello I am interested in training for my three year old husky mixed border collie who has been having a rough time easing up on my other dogs lately";
    const out = truncatePreview(s, 100);
    expect(out.endsWith("…")).toBe(true);
    // the last shown token is a whole word (no dangling partial word)
    const lastWord = out.replace("…", "").trim().split(" ").pop()!;
    expect(s.split(" ")).toContain(lastWord);
  });
});

describe("formatNotification", () => {
  const at = new Date("2026-09-10T15:30:00Z");
  it("new lead includes service, time and preview", () => {
    const s = formatNotification("newLead", {
      service: "Garage door repair",
      at,
      preview: "My door is stuck",
    });
    expect(s).toContain("New LSA lead");
    expect(s).toContain("Garage door repair");
    expect(s).toContain("My door is stuck");
  });
  it("falls back to a generic service label when null", () => {
    const s = formatNotification("newLead", { service: null, at, preview: "hi" });
    expect(s).toContain("LSA lead");
  });
  it("consumer reply quotes the preview", () => {
    const s = formatNotification("consumerReply", {
      service: "HVAC",
      at,
      preview: "Yes tomorrow works",
    });
    expect(s).toContain("replied");
    expect(s).toContain("Yes tomorrow works");
  });
  it("sequence complete reports the follow-up count", () => {
    const s = formatNotification("sequenceComplete", {
      service: "HVAC",
      at,
      followupCount: 3,
    });
    expect(s).toContain("went cold");
    expect(s).toContain("3");
  });
  it("renders the timestamp in the given timezone", () => {
    // 2026-09-10T15:30Z is 11:30 PM in Manila (UTC+8) and 11:30 AM in New York.
    const manila = formatNotification("newLead", { service: "HVAC", at, timeZone: "Asia/Manila" });
    const ny = formatNotification("newLead", { service: "HVAC", at, timeZone: "America/New_York" });
    expect(manila).toContain("11:30");
    expect(manila).toContain("PM");
    expect(ny).toContain("11:30");
    expect(ny).toContain("AM");
  });
});
