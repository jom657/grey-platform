import { validateDraft, sanitizeBlogHtml, countWords, slugifyBlog, BlogSubmitError } from "@/lib/blog/validate";

const para = (n: number) => `<p>${Array.from({ length: n }, (_, i) => `word${i}`).join(" ")}</p>`;
const goodHtml =
  `<h2>One</h2>${para(450)}<p><a href="https://acme.com/ac-repair/">AC repair</a> and ` +
  `<a href="https://www.acme.com/contact/">contact</a></p><h2>Two</h2>${para(450)}`;
const good = {
  keyword: "ac repair tampa",
  title: "AC Repair in Tampa: 5 Signs You Need Help",
  slug: "AC Repair Tampa!",
  metaDescription: "Is your AC blowing warm air in Tampa? Here are five signs you need AC repair, and what to do next.",
  html: goodHtml,
  social: { GBP: "Read our new post", X: "New post — AC tips" },
};

it("sanitizes to the allowlist", () => {
  const out = sanitizeBlogHtml('<h1>x</h1><script>bad()</script><p onclick="x" style="a">ok <a href="javascript:x">l</a></p>');
  expect(out).not.toMatch(/<h1|<script|bad\(\)|onclick|style=|javascript:/);
  expect(out).toContain("<p>ok <a>l</a></p>");
});

it("counts words in text only", () => {
  expect(countWords("<h2>Two words</h2><p>three more words</p>")).toBe(5);
});

it("slugifies", () => {
  expect(slugifyBlog("AC Repair Tampa!")).toBe("ac-repair-tampa");
});

it("accepts a good draft and cleans dashes + slug", () => {
  const out = validateDraft(good, { domain: "acme.com", channels: ["GBP", "X"] });
  expect(out.slug).toBe("ac-repair-tampa");
  expect(out.social.X).toBe("New post, AC tips");
});

it("reports every problem at once", () => {
  try {
    validateDraft(
      {
        ...good,
        title: "x".repeat(61),
        metaDescription: "short",
        html: `<h2>Only</h2>${para(100)}<a href="https://other.com/">x</a>`,
        social: { X: "y".repeat(281), FACEBOOK: "hi" },
      },
      { domain: "acme.com", channels: ["X"] }
    );
    throw new Error("should have thrown");
  } catch (e) {
    expect(e).toBeInstanceOf(BlogSubmitError);
    const m = (e as Error).message;
    expect(m).toMatch(/title/i);
    expect(m).toMatch(/meta description/i);
    expect(m).toMatch(/800/);
    expect(m).toMatch(/H2/);
    expect(m).toMatch(/other\.com/);
    expect(m).toMatch(/internal links/);
    expect(m).toMatch(/X text/);
    expect(m).toMatch(/FACEBOOK is not enabled/);
  }
});

it("rejects links in Instagram text", () => {
  expect(() =>
    validateDraft({ ...good, social: { INSTAGRAM: "see https://acme.com" } }, { domain: "acme.com", channels: ["INSTAGRAM"] })
  ).toThrow(/INSTAGRAM text can't contain links/);
});

it("requires text for every enabled channel", () => {
  expect(() => validateDraft({ ...good, social: { GBP: "x" } }, { domain: "acme.com", channels: ["GBP", "X"] })).toThrow(
    /missing X text/
  );
});
