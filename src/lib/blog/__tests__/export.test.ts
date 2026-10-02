import { htmlToMarkdown, postToMarkdown, postToHtmlDocument, postToDocx, type ExportPost } from "@/lib/blog/export";

const post: ExportPost = {
  title: "Tankless Water Heater Repair: What Goes Wrong",
  slug: "tankless-water-heater-troubleshooting",
  keyword: "tankless water heater repair",
  metaDescription: "Tankless water heater not heating? The real causes and when to repair.",
  reviewNotes: "Service page owns the head term; diagnostic angle.",
  angle: "problem-solution",
  serpScore: 72,
  html:
    "<p><strong>Short answer:</strong> Most problems are scale &amp; ignition.</p>" +
    "<h2>Symptom to cause</h2>" +
    "<table><thead><tr><th>What you see</th><th>Cause</th></tr></thead><tbody><tr><td>Hot then cold</td><td>Scale | flow</td></tr></tbody></table>" +
    "<ul><li>Descale <em>yearly</em></li><li>Clean the screen</li></ul>" +
    "<ol><li>Call us</li><li>We diagnose</li></ol>" +
    '<p>See <a href="/services/water-heaters/">water heater repair</a>.</p>' +
    "<blockquote><p>Fast. Honest. Local.</p></blockquote>",
};

it("converts the allowlisted HTML to Markdown", () => {
  expect(htmlToMarkdown(post.html)).toBe(
    [
      "**Short answer:** Most problems are scale & ignition.",
      "## Symptom to cause",
      "| What you see | Cause |\n|---|---|\n| Hot then cold | Scale \\| flow |",
      "- Descale *yearly*\n- Clean the screen",
      "1. Call us\n2. We diagnose",
      "See [water heater repair](/services/water-heaters/).",
      "> Fast. Honest. Local.",
    ].join("\n\n")
  );
});

it("puts the SEO block and reviewer notes above the article, like the sample files", () => {
  const md = postToMarkdown(post);
  expect(md.startsWith("# SEO BLOCK\n\n- **Target keyword:** tankless water heater repair")).toBe(true);
  expect(md).toContain("- **Content angle:** problem-solution (SERP score 72)");
  expect(md).toContain(`- **SEO title:** ${post.title} (${post.title.length} chars)`);
  expect(md).toContain("- **URL slug:** `/tankless-water-heater-troubleshooting/`");
  expect(md).toContain("## Notes for the reviewer\n\nService page owns the head term");
  expect(md).toContain(`---\n\n# ${post.title}\n\n**Short answer:**`);
});

it("HTML download is a standalone page with the stored body unchanged", () => {
  const html = postToHtmlDocument({ ...post, title: 'A "quoted" <title>' });
  expect(html).toContain("<title>A &quot;quoted&quot; &lt;title&gt;</title>");
  expect(html).toContain(`<meta name="description" content="${post.metaDescription}">`);
  expect(html).toContain(post.html);
  expect(html).not.toContain("Notes for the reviewer");
});

it("builds a .docx (a zip archive)", async () => {
  const buf = await postToDocx(post);
  expect(buf.length).toBeGreaterThan(1000);
  expect(buf.subarray(0, 2).toString()).toBe("PK");
});
