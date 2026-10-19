import { buildDraftPrompt, parseDraft, type DraftContext } from "@/lib/email-replies/prompt";

const ctx = (over: Partial<DraftContext> = {}): DraftContext => ({
  clientName: "Acme Plumbing",
  clientContext: "Family-owned plumber in Tampa.",
  contactName: "Bob",
  thread: [
    {
      id: "1",
      rfcMessageId: "<a@x>",
      from: "Bob <bob@acme.com>",
      fromEmail: "bob@acme.com",
      to: [],
      cc: [],
      subject: "Hero image",
      date: new Date("2026-10-01T10:00:00Z"),
      text: "Can you update the hero image on the home page?",
    },
  ],
  fallbackEmail: "",
  openTasks: [{ title: "Rewrite the About page", column: "In Progress" }],
  doneTasks: [{ title: "Homepage speed fix", doneAt: new Date("2026-09-25T00:00:00Z") }],
  sentReplies: [],
  note: "Say we'll have it done by Friday",
  signOff: "Best,\nMagnet Marketing SEO team",
  ...over,
});

describe("buildDraftPrompt", () => {
  it("includes the client, the email, tasks, the team note, the sign-off and the JSON contract", () => {
    const p = buildDraftPrompt(ctx());
    expect(p).toContain("Acme Plumbing");
    expect(p).toContain("update the hero image");
    expect(p).toContain("Rewrite the About page");
    expect(p).toContain("Homepage speed fix");
    expect(p).toContain("Say we'll have it done by Friday");
    expect(p).toContain("Magnet Marketing SEO team");
    expect(p).toContain("Return ONLY");
    expect(p).toMatch(/never invent dates, prices or results/i);
  });

  it("drops the oldest thread messages first when the thread is too long", () => {
    const big = "x".repeat(7000);
    const thread = [
      { ...ctx().thread![0], id: "old", text: `OLDEST ${big}`, date: new Date("2026-09-01") },
      { ...ctx().thread![0], id: "mid", text: `MIDDLE ${big}`, date: new Date("2026-09-15") },
      { ...ctx().thread![0], id: "new", text: "NEWEST question", date: new Date("2026-10-01") },
    ];
    const p = buildDraftPrompt(ctx({ thread }));
    expect(p).toContain("NEWEST question");
    expect(p).toContain("MIDDLE");
    expect(p).not.toContain("OLDEST");
    expect(p.indexOf("MIDDLE")).toBeLessThan(p.indexOf("NEWEST"));
  });

  it("uses the fallback email text when there is no thread", () => {
    const p = buildDraftPrompt(ctx({ thread: null, fallbackEmail: "Summary: wants a new hero image" }));
    expect(p).toContain("wants a new hero image");
  });
});

describe("parseDraft", () => {
  it("reads fenced JSON with prose around it and strips dashes from the body", () => {
    const out = parseDraft('Here you go:\n```json\n{"subject":"Re: Hero","body":"Hi Bob — on it.","flags":["no date given"]}\n```');
    expect(out).toEqual({ subject: "Re: Hero", body: "Hi Bob, on it.", flags: ["no date given"] });
  });

  it("returns null for garbage or an empty body", () => {
    expect(parseDraft("sorry, I can't")).toBeNull();
    expect(parseDraft('{"subject":"x","body":"  ","flags":[]}')).toBeNull();
  });

  it("flattens line breaks in the subject (no header injection)", () => {
    expect(parseDraft('{"subject":"Re: x\\r\\nBcc: evil@x.com","body":"y"}')?.subject).toBe("Re: x Bcc: evil@x.com");
  });

  it("defaults flags to []", () => {
    expect(parseDraft('{"subject":"x","body":"y"}')).toEqual({ subject: "x", body: "y", flags: [] });
  });
});
