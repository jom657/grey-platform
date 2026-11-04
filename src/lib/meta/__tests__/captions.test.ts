import { buildReelCaptions, type ReelCaptionInput } from "@/lib/meta/captions";

const base: ReelCaptionInput = {
  caption: "Three reasons your drain smells — fix it.",
  metaDescription: "Why drains smell.",
  businessName: "Acme Plumbing",
  phone: "(813) 555-0100",
  cityState: "Tampa, FL",
  postUrl: "https://acme.com/p",
  mapsUri: "https://maps.google.com/?cid=1",
  hashtags: ["#plumbing", "#Shorts", "#fyp", "#plumbing", "#tampa"],
};

test("facebook has caption, NAP, post link, maps link, hashtags in order", () => {
  const { facebook: fb } = buildReelCaptions(base);
  const order = ["Three reasons", "Acme Plumbing", "(813) 555-0100", "Tampa, FL", "Read the full guide: https://acme.com/p", "Find us on Google: https://maps.google.com/?cid=1"].map(
    (s) => fb.indexOf(s)
  );
  expect(order.every((i) => i >= 0)).toBe(true);
  expect([...order].sort((a, b) => a - b)).toEqual(order);
  expect(fb.endsWith("#plumbing #tampa")).toBe(true);
});

test("instagram has no URL at all", () => {
  const { instagram: ig } = buildReelCaptions(base);
  expect(ig).not.toMatch(/https?:\/\//);
  expect(ig).toContain("Full guide on our website");
  expect(ig.endsWith("#plumbing #tampa")).toBe(true);
});

test("instagram strips a URL inside the caption", () => {
  const { instagram } = buildReelCaptions({ ...base, caption: "See https://x.com now" });
  expect(instagram).toContain("See now");
});

test("drops #Shorts and banned tags, dedupes, max 5", () => {
  const { facebook } = buildReelCaptions({ ...base, hashtags: ["a1", "#a2", "a3", "#Shorts", "#viral", "a4", "a5", "a6", "a7"] });
  const tags = facebook.split("\n").pop()!.split(" ");
  expect(tags).toEqual(["#a1", "#a2", "#a3", "#a4", "#a5"]);
});

test("strips dashes and angle brackets", () => {
  const { facebook, instagram } = buildReelCaptions({ ...base, caption: "<b>Fix</b> — today – now" });
  for (const s of [facebook, instagram]) expect(s).not.toMatch(/[—–<>]/);
});

test("caps facebook at 2000 and instagram at 2200 keeping the tail", () => {
  const long = Array.from({ length: 1000 }, (_, i) => `word${i}`).join(" ");
  const { facebook, instagram } = buildReelCaptions({ ...base, caption: long });
  expect(facebook.length).toBeLessThanOrEqual(2000);
  expect(instagram.length).toBeLessThanOrEqual(2200);
  expect(facebook.endsWith("#plumbing #tampa")).toBe(true);
  expect(instagram.endsWith("#plumbing #tampa")).toBe(true);
  expect(facebook).toContain("…");
});

test("no post link: facebook has no Read the full guide, instagram has no Full guide", () => {
  const { facebook, instagram } = buildReelCaptions({ ...base, postUrl: null });
  expect(facebook).not.toContain("Read the full guide");
  expect(instagram).not.toContain("Full guide");
});

test("falls back to the meta description when there's no caption", () => {
  expect(buildReelCaptions({ ...base, caption: null }).facebook.startsWith("Why drains smell.")).toBe(true);
});
