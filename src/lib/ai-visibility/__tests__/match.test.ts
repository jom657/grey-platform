import { brandNames, matchAnswer, normalizeName, siteDomain } from "@/lib/ai-visibility/match";
import type { EngineAnswer } from "@/lib/ai-visibility/types";

const answer = (over: Partial<EngineAnswer> = {}): EngineAnswer => ({ text: "", links: [], entities: [], ...over });
const link = (url: string, domain: string) => ({ url, domain, title: null });
const ctx = { question: "What's the best roofing company in Austin, TX?", competitors: [] as string[] };

describe("siteDomain", () => {
  it.each([
    ["https://www.acme.com/contact", "acme.com"],
    ["acme.com", "acme.com"],
    ["ACME.COM/", "acme.com"],
    ["http://shop.acme.co.uk", "shop.acme.co.uk"],
  ])("%s → %s", (w, d) => expect(siteDomain(w)).toBe(d));
  it("null for nothing or garbage", () => {
    expect(siteDomain(null)).toBeNull();
    expect(siteDomain("   ")).toBeNull();
    expect(siteDomain("not a site")).toBeNull();
  });
});

describe("names", () => {
  it("normalises legal suffixes, & and a leading the", () => {
    expect(normalizeName("Acme Roofing LLC")).toBe("acme roofing");
    expect(normalizeName("The Smith & Sons Co.")).toBe("smith and sons");
  });
  it("drops weak one-word names and dedupes", () => {
    expect(brandNames("Precision", [null, "Precision"], ctx.question)).toEqual([]);
    expect(brandNames("Zentrix", ["ZENTRIX"], ctx.question)).toEqual(["zentrix"]);
    expect(brandNames("Acme Roofing LLC", ["Acme Roofing - Austin"], ctx.question)).toEqual(["acme roofing", "acme roofing austin"]);
  });
});

describe("matchAnswer", () => {
  const brand = { names: ["acme roofing"], domain: "acme.com" };

  it("a link on a subdomain counts; a look-alike domain doesn't", () => {
    expect(matchAnswer(answer({ links: [link("https://blog.acme.com/x", "blog.acme.com")] }), brand, ctx)).toMatchObject({ found: true, how: "link" });
    expect(matchAnswer(answer({ links: [link("https://notacme.com", "notacme.com")] }), brand, ctx)).toMatchObject({ found: false, how: null });
  });

  it("the bare domain in the text is a link", () => {
    expect(matchAnswer(answer({ text: "Visit acme.com for a quote." }), brand, ctx)).toMatchObject({ found: true, how: "link" });
  });

  it("the full name as a whole phrase is a name match with a snippet", () => {
    const m = matchAnswer(answer({ text: "Roofers are busy. Call Acme Roofing today. Others exist." }), brand, ctx);
    expect(m).toMatchObject({ found: true, how: "name", snippet: "Call Acme Roofing today." });
  });

  it("part of the name, or the name inside a longer word, isn't found", () => {
    expect(matchAnswer(answer({ text: "acme roofers are great" }), brand, ctx).found).toBe(false);
    expect(matchAnswer(answer({ text: "Try Acme Roofingco." }), brand, ctx).found).toBe(false);
  });

  it("a one-word brand matches only as a whole word", () => {
    const z = { names: ["zentrix"], domain: null };
    expect(matchAnswer(answer({ text: "Zentrix is good." }), z, ctx).found).toBe(true);
    expect(matchAnswer(answer({ text: "Zentrixx is good." }), z, ctx).found).toBe(false);
  });

  it("an entity title with a suffix matches by name", () => {
    expect(matchAnswer(answer({ entities: [{ title: "ACME ROOFING, LLC", domains: [] }] }), brand, ctx)).toMatchObject({ found: true, how: "name" });
  });

  it("an entity url on the client's domain is a link", () => {
    expect(matchAnswer(answer({ entities: [{ title: "Someone", domains: ["www.acme.com"] }] }), brand, ctx)).toMatchObject({ found: true, how: "link" });
  });

  it("link wins over name", () => {
    expect(matchAnswer(answer({ text: "Acme Roofing", links: [link("https://acme.com", "acme.com")] }), brand, ctx).how).toBe("link");
  });

  it("lists other businesses named and cited sites, without the client", () => {
    const m = matchAnswer(
      answer({
        text: "Try Acme Roofing or Bolt Roofing.",
        entities: [{ title: "Acme Roofing", domains: ["acme.com"] }, { title: "Top Roof Co", domains: ["toproof.com"] }],
        links: [link("https://www.yelp.com/a", "www.yelp.com"), link("https://yelp.com/b", "yelp.com"), link("https://acme.com", "acme.com")],
      }),
      brand,
      { ...ctx, competitors: ["Bolt Roofing", "Never Mentioned"] },
    );
    expect(m.named).toEqual(["Top Roof Co", "Bolt Roofing"]);
    expect(m.sources).toEqual(["yelp.com"]);
  });

  it("nothing to match with finds nothing", () => {
    expect(matchAnswer(answer({ text: "anything" }), { names: [], domain: null }, ctx).found).toBe(false);
  });
});
