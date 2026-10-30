import { buildPalette, contrast, textSafe, paletteProblems, toE164, PaletteError, parseDesign } from "@/lib/blog/template/brand";
import { validateDoc, docToSemanticHtml, contactPage } from "@/lib/blog/doc";
import { renderTemplate, asWordPressHtmlBlock, TemplateGuardError, templateGuards } from "@/lib/blog/template/render";
import { colorsFromCss, pickBrand } from "@/lib/blog/template/detect";
import { usEnglishHits } from "@/lib/blog/us-english";
import { siteSetupCss } from "@/lib/blog/template/site-css";
import { designFromBrandColors, displayPhone } from "@/lib/blog/template/post";
import { SULFUR_CTX, SULFUR_DOC } from "./fixtures/sulfur-doc";

const BELIEVE = { accent: "#FFC30C", dark: "#231129" };

describe("brand palette (build.py colour rules)", () => {
  it("derives a readable text shade from a light brand colour and dark button text", () => {
    const p = buildPalette(BELIEVE);
    expect(contrast(p.accentText, "#FFFFFF")).toBeGreaterThanOrEqual(4.5);
    expect(p.accent).toBe("#FFC30C"); // fills keep the brand colour
    expect(p.onAccent).toBe("#231129"); // yellow wants dark text
    expect(buildPalette({ accent: "#0066E1", dark: "#181818" }).onAccent).toBe("#FFFFFF"); // blue wants white
  });

  it("Fortress gold is 2.13:1 on white, so it never ships as text", () => {
    expect(contrast("#D2AC67", "#FFFFFF")).toBeCloseTo(2.13, 1);
    expect(contrast(textSafe("#D2AC67"), "#FFFFFF")).toBeGreaterThanOrEqual(4.5);
  });

  it("refuses a dark panel white text can't be read on", () => {
    expect(() => buildPalette({ accent: "#0066E1", dark: "#9AB0C8" })).toThrow(PaletteError);
    expect(paletteProblems(buildPalette(BELIEVE))).toEqual([]);
  });

  it("parses saved settings and phone numbers", () => {
    expect(parseDesign({ accent: "ffc30c", dark: "#231129", trust: ["A", " ", "B"] })).toMatchObject({ accent: "#FFC30C", trust: ["A", "B"] });
    expect(parseDesign({ accent: "nope" })).toBeNull();
    expect(toE164("(208) 690-4948")).toBe("+12086904948");
    expect(displayPhone("+12086904948")).toBe("(208) 690-4948");
  });

  it("falls back to the project Overview colours: darkest = dark, most saturated = accent", () => {
    expect(designFromBrandColors('["#FFC30C", "#231129", "#FBF7EC"]')).toMatchObject({ accent: "#FFC30C", dark: "#231129" });
    expect(designFromBrandColors("not json")).toBeNull();
  });
});

describe("post config (freelancer blueprint + template guards)", () => {
  it("accepts the reference post and resolves reviews, posts and the contact page", () => {
    const r = validateDoc(SULFUR_DOC, SULFUR_CTX);
    expect(r.problems).toEqual([]);
    expect(r.doc!.resolved.reviews.rev1).toEqual({
      quote: SULFUR_CTX.reviews[0].text,
      name: "Josephine M.",
      source: "Google review",
    });
    expect(r.doc!.resolved.contactUrl).toBe("https://callbelieveplumbing.com/contact-us/");
    expect(r.doc!.resolved.services).toEqual([{ url: "https://callbelieveplumbing.com/services/maintenance/", text: "Water Heater Maintenance" }]);
  });

  it("lists every structural problem at once", () => {
    const bad = {
      ...SULFUR_DOC,
      promise: "Hi",
      blocks: [
        { type: "section", heading: "One", paragraphs: ["Short."] },
        { type: "callout", kind: "key", label: "A", html: "x" },
        { type: "callout", kind: "key", label: "B", html: "y" },
        { type: "review", reviewId: "nope" },
        { type: "also_read", url: "https://other.com/x/" },
        { type: "faq", items: [{ q: "No question mark", a: "a" }] },
        { type: "wat" },
      ],
    };
    const msg = validateDoc(bad, SULFUR_CTX).problems.join(" | ");
    for (const part of [
      "doc.promise",
      "at least 3 section blocks",
      'last section must be "Bottom Line"',
      'at most 1 "key" callout',
      "reviewId must be one of",
      "url must be one of blog_run_context.recentPosts",
      'exactly 3 "also_read"',
      "3-6 questions",
      "unknown block type",
      "must be 800-2200 words",
    ])
      expect(msg).toContain(part);
  });

  it("allows one relevant outbound citation, never social / forums / directories", () => {
    const withLink = (href: string) => ({
      ...SULFUR_DOC,
      blocks: [...SULFUR_DOC.blocks.slice(0, -1), { type: "prose", paragraphs: [`See <a href="${href}">the guidance</a>.`] }, SULFUR_DOC.blocks.at(-1)],
    });
    expect(validateDoc(withLink("https://www.epa.gov/burnwise"), SULFUR_CTX).problems).toEqual([]);
    expect(validateDoc(withLink("https://www.reddit.com/r/Plumbing/"), SULFUR_CTX).problems.join()).toMatch(/never social, forums or directories/);
    expect(validateDoc(withLink("http://example.org/"), SULFUR_CTX).problems.join()).toMatch(/must be https/);
  });

  it("catches UK spellings and buzzwords; strips dashes and unsafe HTML", () => {
    const d = { ...SULFUR_DOC, dek: `${SULFUR_DOC.dek} The colour changes — <script>x()</script><b>leverage</b> it.` };
    const r = validateDoc(d, SULFUR_CTX);
    expect(r.problems.join()).toMatch(/colour -> color.*|.*buzzwords: leverage/);
    expect(r.doc!.dek).not.toMatch(/—|<script|<b>/);
    expect(usEnglishHits("The sulphur odour")).toEqual([
      ["sulphur", "sulfur"],
      ["odour", "odor"],
    ]);
  });

  it("semantic html carries media markers and also-read links for the checks and downloads", () => {
    const { doc } = validateDoc(SULFUR_DOC, SULFUR_CTX);
    const html = docToSemanticHtml(doc!);
    expect(html).toContain("<p>[media:1]</p>");
    expect(html).toContain('<strong>Also read:</strong> <a href="https://callbelieveplumbing.com/water-heater-leaking/">Why Is My Water Heater Leaking?</a>');
    expect(html).not.toMatch(/style=|<div/);
  });

  it("finds the contact page", () => {
    expect(contactPage([{ title: "Home", url: "https://a.com/" }, { title: "Get a Quote", url: "https://a.com/free-estimate/" }])).toBe("https://a.com/free-estimate/");
  });
});

describe("render (build.py port)", () => {
  const settings = {
    palette: buildPalette(BELIEVE),
    domain: "callbelieveplumbing.com",
    cta: {
      tel: "+12086904948",
      phoneDisplay: "(208) 690-4948",
      quoteUrl: "https://callbelieveplumbing.com/contact-us/",
      micro1: "Sandpoint, Hayden and North Idaho",
      micro2: "Fast. Honest. Local.",
      secondaryLabel: "Get in Touch",
      trust: ["Sandpoint and Hayden, ID", "Serving North Idaho"],
    },
  };
  const { doc } = validateDoc(SULFUR_DOC, SULFUR_CTX);

  it("renders the agency layout in the brand colours", () => {
    const html = renderTemplate(doc!, settings, {
      media: () => ({ kind: "image", src: "https://x/1.jpg", alt: "Two tank water heaters", caption: null }),
      afterFirstSection: "<!--VIDEO-->",
    });
    expect(html.startsWith('<div class="mm-post" style="max-width:700px;margin-left:auto;margin-right:auto;">')).toBe(true);
    expect(html).toContain("border-left:6px solid #FFC30C"); // intro panel
    expect(html).toContain('href="tel:+12086904948">Call (208) 690-4948</a>');
    expect(html).toContain("On This Page");
    expect(html).toContain('href="#s1">01 What Causes a Sulfur Smell in Hot Water?</a>');
    expect(html).toContain('<div id="s4"></div>');
    expect(html).toContain("background-color:#231129;border-radius:4px;padding:24px 28px"); // key callout
    expect(html).toContain("Step 3 of 3");
    expect(html).toContain("Josephine M.");
    expect(html).toContain("aspect-ratio:3/2");
    expect(html).toContain("<strong>Also Read:</strong>");
    expect(html).toContain("Related Reading");
    expect(html).toContain("&#10003; Serving North Idaho");
    expect(html.indexOf("<!--VIDEO-->")).toBeLessThan(html.indexOf('<div id="s2">'));
    expect(html.indexOf("<!--VIDEO-->")).toBeGreaterThan(html.indexOf('<div id="s1">'));
    // service link inside the copy, styled like build.py link()
    expect(html).toContain(`<a style="color:${settings.palette.accentText};font-weight:bold;" href="https://callbelieveplumbing.com/services/maintenance/">`);
    expect(html).not.toMatch(/<h1|—/);
  });

  it("opens outbound links in a new tab", () => {
    const d = { ...doc!, blocks: [{ type: "prose" as const, paragraphs: ['<a href="https://www.epa.gov/x">EPA</a>'] }] };
    expect(renderTemplate(d, settings)).toContain('href="https://www.epa.gov/x" target="_blank" rel="noopener"');
  });

  it("guards: dashes, H1s and empty headings never ship", () => {
    expect(() => templateGuards("<p>a — b</p>")).toThrow(TemplateGuardError);
    expect(() => templateGuards("<h1>x</h1>")).toThrow(/H1/);
    expect(() => templateGuards('<h2 style="x"> </h2>')).toThrow(/empty heading/);
    expect(asWordPressHtmlBlock("<div></div>")).toBe("<!-- wp:html -->\n<div></div>\n<!-- /wp:html -->");
  });
});

describe("brand detection", () => {
  it("reads Elementor global colours and picks dark + accent", () => {
    const css =
      ".elementor-kit-5{--e-global-color-primary:#231129;--e-global-color-secondary:#FFEDCC;--e-global-color-text:#2A2330;--e-global-color-accent:#FFC30C;}";
    const found = colorsFromCss(css);
    expect(found.map((f) => f.name)).toEqual(["e-global-color-primary", "e-global-color-secondary", "e-global-color-text", "e-global-color-accent"]);
    expect(pickBrand(found)).toEqual({ accent: "#FFC30C", dark: "#231129" });
  });

  it("reads WordPress theme presets", () => {
    const found = colorsFromCss(":root{--wp--preset--color--base:#ffffff;--wp--preset--color--primary:#0066e1;--wp--preset--color--contrast:#161616}");
    expect(pickBrand(found)).toMatchObject({ accent: "#0066E1" });
  });

  it("site CSS puts the font import first, for the chosen wrapper", () => {
    const css = siteSetupCss("ff-article");
    expect(css.startsWith("@import url('https://fonts.googleapis.com/css2?family=Inter")).toBe(true);
    expect(css).toContain(".ff-article li { line-height: 1.78 !important; }");
  });
});

describe("beforeCta", () => {
  it("goes right before the closing CTA panel", () => {
    const { doc } = validateDoc(SULFUR_DOC, SULFUR_CTX);
    const settings = {
      palette: buildPalette(BELIEVE),
      domain: "callbelieveplumbing.com",
      cta: { tel: null, phoneDisplay: null, quoteUrl: null },
    };
    const html = renderTemplate(doc!, settings, { beforeCta: '<div id="local-map"></div>' });
    const at = html.indexOf('id="local-map"');
    expect(at).toBeGreaterThan(-1);
    expect(at).toBeLessThan(html.indexOf(doc!.cta.headline));
    expect(html.indexOf("Disclaimer")).toBeLessThan(at);
  });
});
