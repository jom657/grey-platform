import { buildYoutubeMeta, type YoutubeMetaInput } from "@/lib/youtube/meta";

const base: YoutubeMetaInput = {
  title: "Why does my drain smell?",
  postTitle: "Sewer Smell in the Bathroom: Causes and Fixes",
  caption: "Three reasons a drain smells like sewer, and what fixes each one.",
  metaDescription: "Why your bathroom drain smells like sewer and how a plumber fixes it.",
  businessName: "Acme Plumbing",
  phone: "(813) 555-0100",
  cityState: "Tampa, FL",
  postUrl: "https://x.com/p",
  mapsUri: "https://maps.google.com/?cid=1",
  hashtags: ["#plumbing", "#tampa"],
};

describe("buildYoutubeMeta title", () => {
  it("uses the Short title and appends #Shorts", () => {
    expect(buildYoutubeMeta(base).title).toBe("Why does my drain smell? #Shorts");
  });
  it("falls back to the post title", () => {
    expect(buildYoutubeMeta({ ...base, title: null }).title.startsWith(base.postTitle)).toBe(true);
  });
  it("trims a long title to 100 chars including #Shorts, on a word boundary", () => {
    const long = Array.from({ length: 30 }, (_, i) => `word${i}`).join(" ");
    const { title } = buildYoutubeMeta({ ...base, title: long });
    expect(title.length).toBeLessThanOrEqual(100);
    expect(title.endsWith(" #Shorts")).toBe(true);
    const body = title.slice(0, -" #Shorts".length);
    expect(long.startsWith(body)).toBe(true);
    expect(long[body.length]).toBe(" ");
  });
});

describe("buildYoutubeMeta description", () => {
  it("orders caption, NAP, post link, Google link, hashtags", () => {
    const d = buildYoutubeMeta(base).description;
    const order = [base.caption!, "Acme Plumbing", "(813) 555-0100", "Read the full guide: https://x.com/p", "Find us on Google: https://maps.google.com/?cid=1", "#Shorts"].map((s) =>
      d.indexOf(s)
    );
    expect(order.every((i) => i >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
  });
  it("omits missing lines", () => {
    const d = buildYoutubeMeta({ ...base, phone: null, postUrl: null, mapsUri: null, cityState: null }).description;
    expect(d).not.toContain("Read the full guide");
    expect(d).not.toContain("Find us on Google");
    expect(d).not.toMatch(/null|undefined/);
    expect(d).toContain("Acme Plumbing");
  });
  it("falls back to the meta description when there's no caption", () => {
    expect(buildYoutubeMeta({ ...base, caption: null }).description).toContain(base.metaDescription!);
  });
  it("keeps number ranges readable", () => {
    const d = buildYoutubeMeta({ ...base, caption: "Done in 2–3 days, 10 — 12 hours of work" }).description;
    expect(d).toContain("2-3 days");
    expect(d).toContain("10-12 hours");
  });
  it("strips angle brackets and dashes", () => {
    const d = buildYoutubeMeta({ ...base, caption: "Fast <b>fix</b> — same day – guaranteed" }).description;
    expect(d).not.toMatch(/[<>—–]/);
  });
  it("caps the description at 5000 chars, shortening the caption first", () => {
    const d = buildYoutubeMeta({ ...base, caption: "a".repeat(6000) }).description;
    expect(d.length).toBeLessThanOrEqual(5000);
    expect(d).toContain("Acme Plumbing");
    expect(d).toContain("#Shorts");
  });
});

describe("buildYoutubeMeta byte limit", () => {
  it("keeps the description under 5000 UTF-8 bytes with a long multi-byte caption", () => {
    const d = buildYoutubeMeta({ ...base, caption: "“Fast” fix ✅ ".repeat(800) }).description;
    expect(Buffer.byteLength(d, "utf8")).toBeLessThanOrEqual(5000);
    expect(d).toContain("Acme Plumbing");
    expect(d).toContain("#Shorts");
  });
});

describe("buildYoutubeMeta hashtags", () => {
  it("caps hashtags at 5 and adds #Shorts once", () => {
    const tags = ["#a1", "#b2", "#shorts", "#c3", "#d4", "#e5", "#f6", "#g7"];
    const d = buildYoutubeMeta({ ...base, hashtags: tags }).description;
    const line = d.split("\n").pop()!;
    expect(line.match(/#\w+/g)).toHaveLength(5);
    expect(line.match(/#shorts/gi)).toHaveLength(1);
  });
  it("normalizes hashtags", () => {
    const d = buildYoutubeMeta({ ...base, hashtags: ["drain cleaning", "#Tampa"] }).description;
    expect(d).toContain("#draincleaning #Tampa");
  });
  it("returns tags without # and deduped", () => {
    const { tags } = buildYoutubeMeta({ ...base, hashtags: ["#Tampa", "tampa", "#plumbing"] });
    expect(tags).toEqual(["Tampa", "plumbing", "Shorts"]);
  });
});
