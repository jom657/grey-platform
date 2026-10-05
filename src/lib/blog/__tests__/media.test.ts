import { validateMedia, renderBlogHtml, parseMedia, type MediaInput, type MediaItem } from "@/lib/blog/media";
import { brandColor, normalizeHex } from "@/lib/blog/color";
import { parseChannelInput } from "@/lib/youtube/channel";

const allowed = { photoIds: new Set(["p1", "p2"]), videoIds: new Set(["dQw4w9WgXcQ"]) };
const body = "<p><strong>Short answer:</strong> x</p><p>[media:1]</p><h2>A</h2><p>[media:2]</p><p>[media:3]</p>";
const media: MediaInput[] = [
  { kind: "photo", driveFileId: "p1", alt: "Tankless heater install in Mesa", caption: "Our install — last week" },
  { kind: "graphic", template: "checklist", title: "Signs of trouble", items: ["Rust", "Noise", "Leaks"], alt: "Checklist of warning signs" },
  { kind: "video", youtubeId: "dQw4w9WgXcQ", title: "How we flush a heater" },
];

it("accepts a valid list and cleans dashes", () => {
  const r = validateMedia(body, media, allowed);
  expect(r.problems).toEqual([]);
  expect(r.items[0]).toMatchObject({ n: 1, kind: "photo", caption: "Our install, last week" });
  expect(r.items[1]).toMatchObject({ n: 2, kind: "graphic", driveFileId: null, spec: { template: "checklist", items: ["Rust", "Noise", "Leaks"] } });
});

it("reports unknown photos/videos, unplaced items, stray markers and limits", () => {
  const bad: MediaInput[] = [
    { kind: "photo", driveFileId: "nope", alt: "ok alt text" },
    { kind: "video", youtubeId: "AAAAAAAAAAA" },
    { kind: "video", youtubeId: "dQw4w9WgXcQ" },
  ];
  const r = validateMedia("<p>[media:1]</p><p>see [media:2] here</p><p>[media:9]</p>", bad, allowed);
  const all = r.problems.join(" | ");
  expect(all).toMatch(/media\[1\]\.driveFileId is not one of this client's photos/);
  expect(all).toMatch(/media\[2\]\.youtubeId must be one of the client's videos/);
  expect(all).toMatch(/at most 1 video/);
  expect(all).toMatch(/must be alone in its own <p>/);
  expect(all).toMatch(/\[media:9\] has no item/);
  expect(all).toMatch(/media\[3\] is never placed/);
});

it("checks graphic data per template", () => {
  const r = validateMedia("<p>[media:1]</p>", [{ kind: "graphic", template: "comparison", title: "X vs Y", columns: ["X"], rows: [], alt: "A comparison" }], allowed);
  expect(r.problems.join(" | ")).toMatch(/columns needs exactly 2 headings.*rows needs 2-6 entries/);
});

const items: MediaItem[] = [
  { n: 1, kind: "photo", driveFileId: "p1", alt: 'Heater "A"', caption: "Cap", wpMediaId: 7, wpUrl: "https://acme.com/wp-content/a.jpg" },
  { n: 2, kind: "graphic", spec: { template: "steps", title: "T", items: ["a", "b", "c"] }, alt: "Steps", caption: null, driveFileId: "g1" },
  { n: 3, kind: "video", youtubeId: "dQw4w9WgXcQ", title: "Flush", caption: null },
];

it("renders WordPress HTML: uploaded images, embed block, drops images not uploaded", () => {
  const html = renderBlogHtml(body, items, { mode: "wordpress" });
  expect(html).toContain('<img src="https://acme.com/wp-content/a.jpg" alt="Heater &quot;A&quot;" class="wp-image-7" />');
  expect(html).toContain("<figcaption>Cap</figcaption>");
  expect(html).toContain("<!-- wp:embed");
  expect(html).toContain("\nhttps://www.youtube.com/watch?v=dQw4w9WgXcQ\n");
  expect(html).not.toContain("[media:2]");
  expect(html).not.toContain("g1");
});

it("renders the preview through the media route and downloads as placeholders", () => {
  const prev = renderBlogHtml(body, items, { mode: "preview", imageUrl: (n) => `/m/${n}` });
  expect(prev).toContain('src="/m/1"');
  expect(prev).toContain('src="/m/2"');
  expect(prev).toContain("youtube-nocookie.com/embed/dQw4w9WgXcQ");
  const text = renderBlogHtml(body, items, { mode: "text" });
  expect(text).toContain("<p><em>[Image: Heater &quot;A&quot;]</em></p>");
  expect(text).toContain("<p><em>[Graphic: Steps]</em></p>");
  expect(text).toContain('<p>Video: <a href="https://www.youtube.com/watch?v=dQw4w9WgXcQ">Flush</a></p>');
});

it("removes markers without a media list", () => {
  expect(renderBlogHtml("<p>a</p><p>[media:1]</p>", null, { mode: "wordpress" })).toBe("<p>a</p>");
  expect(parseMedia("junk")).toEqual([]);
});

it("brand colors fall back to navy when missing or too light", () => {
  expect(normalizeHex("0E7490")).toBe("#0e7490");
  expect(brandColor("#0e7490")).toBe("#0e7490");
  expect(brandColor("#fafafa")).toBe("#173d73");
  expect(brandColor(null)).toBe("#173d73");
});

it("parses YouTube channel inputs", () => {
  expect(parseChannelInput("https://www.youtube.com/@believeplumbing")).toEqual({ handle: "@believeplumbing" });
  expect(parseChannelInput("@acme_air")).toEqual({ handle: "@acme_air" });
  expect(parseChannelInput("youtube.com/channel/UC1234567890123456789012")).toEqual({ id: "UC1234567890123456789012" });
  expect(parseChannelInput("https://youtube.com/c/AcmeAir")).toEqual({ username: "AcmeAir" });
  expect(parseChannelInput("https://vimeo.com/acme")).toBeNull();
  expect(parseChannelInput("")).toBeNull();
});
