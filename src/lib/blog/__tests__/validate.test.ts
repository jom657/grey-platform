import { validateDraft, sanitizeBlogHtml, countWords, slugifyBlog, normPath, BlogSubmitError } from "@/lib/blog/validate";

const para = (n: number) => `<p>${Array.from({ length: n }, (_, i) => `word${i}`).join(" ")}</p>`;
const faq =
  "<h2>Frequently asked questions</h2><h3>How long does it take?</h3><p>A day.</p>" +
  "<h3>Do I need a permit?</h3><p>Yes.</p><h3>Is it worth it?</h3><p>Usually.</p>";
const goodHtml =
  `<p><strong>Short answer:</strong> It depends.</p><h2>One</h2>${para(400)}` +
  `<p><a href="https://acme.com/ac-repair/">AC repair</a> and <a href="/contact/">contact</a> or ` +
  `<a href="tel:5551234567">call</a></p><h2>Two</h2>${para(400)}` +
  `<table><thead><tr><th>Sign</th><th>Cause</th></tr></thead><tbody><tr><td>Warm air</td><td>Refrigerant</td></tr></tbody></table>` +
  faq;
const good = {
  keyword: "ac repair tampa",
  title: "AC Repair in Tampa: 5 Signs You Need Help",
  slug: "AC Repair Tampa!",
  metaDescription:
    "Is your AC blowing warm air in Tampa? Here are five signs you need AC repair, what causes each one, and what to do about it next.",
  html: goodHtml,
  social: { GBP: "Read our new post about warm air.", X: "New post — AC tips" },
  notes: "Pillar post. Checked /ac-repair/.",
};
const opts = { domain: "acme.com", channels: ["GBP", "X"] as ("GBP" | "X")[] };

it("sanitizes to the allowlist and keeps tables", () => {
  const out = sanitizeBlogHtml(
    '<h1>x</h1><script>bad()</script><p onclick="x" style="a">ok <a href="javascript:x">l</a></p><table><tr><td>c</td></tr></table>'
  );
  expect(out).not.toMatch(/<h1|<script|bad\(\)|onclick|style=|javascript:/);
  expect(out).toContain("<p>ok <a>l</a></p>");
  expect(out).toContain("<td>c</td>");
});

it("counts words in text only", () => {
  expect(countWords("<h2>Two words</h2><p>three more words</p>")).toBe(5);
});

it("slugifies and normalizes paths", () => {
  expect(slugifyBlog("AC Repair Tampa!")).toBe("ac-repair-tampa");
  expect(normPath("/Services/Drain/?x=1")).toBe("/services/drain");
  expect(normPath("/")).toBe("/");
});

it("accepts a good draft (relative links count as internal) and cleans dashes + slug", () => {
  const out = validateDraft(good, opts);
  expect(out.slug).toBe("ac-repair-tampa");
  expect(out.social.X).toBe("New post, AC tips");
  expect(out.notes).toBe("Pillar post. Checked /ac-repair/.");
});

it("rejects internal links to pages that don't exist when the site list is known", () => {
  expect(() => validateDraft(good, { ...opts, knownPaths: ["/", "/about/", "/contact/", "/services/"] })).toThrow(
    /\/ac-repair\/ is not a page on the site/
  );
  expect(() =>
    validateDraft(good, { ...opts, knownPaths: ["/", "/ac-repair/", "/contact/"] })
  ).not.toThrow();
});

it("reports every problem at once", () => {
  try {
    validateDraft(
      {
        ...good,
        title: "x".repeat(61),
        metaDescription: "short",
        html: `<h2>Only</h2>${para(100)} we leverage it<a href="https://other.com/">x</a>`,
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
    expect(m).toMatch(/Short answer/);
    expect(m).toMatch(/H2/);
    expect(m).toMatch(/FAQ/);
    expect(m).toMatch(/other\.com/);
    expect(m).toMatch(/internal links/);
    expect(m).toMatch(/AI buzzwords from the post: leverage/);
    expect(m).toMatch(/X text/);
    expect(m).toMatch(/FACEBOOK is not enabled/);
  }
});

it("applies the Instagram and GBP caption rules", () => {
  expect(() =>
    validateDraft({ ...good, social: { INSTAGRAM: "see https://acme.com #a #b #c" } }, { domain: "acme.com", channels: ["INSTAGRAM"] })
  ).toThrow(/INSTAGRAM text can't contain links/);
  expect(() =>
    validateDraft({ ...good, social: { INSTAGRAM: "Warm air? #ACRepair #fyp" } }, { domain: "acme.com", channels: ["INSTAGRAM"] })
  ).toThrow(/generic hashtags: #fyp.*needs 3-6/);
  expect(() =>
    validateDraft({ ...good, social: { GBP: "Call (813) 555-1234 #AC" } }, { domain: "acme.com", channels: ["GBP"] })
  ).toThrow(/GBP text can't contain hashtags.*phone number/);
});

it("requires text for every enabled channel", () => {
  expect(() => validateDraft({ ...good, social: { GBP: "x" } }, opts)).toThrow(/missing X text/);
});
