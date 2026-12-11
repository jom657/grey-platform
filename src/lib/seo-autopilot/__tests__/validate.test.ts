import {
  validateTitleMeta,
  validateSchemaDraft,
  validateRefreshDraft,
  type TitleMetaDraft,
  type SchemaDraft,
  type RefreshDraft,
  type Facts,
} from "@/lib/seo-autopilot/validate";
import { siteHost } from "@/lib/seo-autopilot/urls";

const meta = (n: number, prefix = "Water heater repair in Tampa. ") => (prefix + "x".repeat(200)).slice(0, n);
const okTM: TitleMetaDraft = {
  title: "Water Heater Repair in Tampa | Same-Day | Acme",
  metaDescription: meta(150),
  altTitle: "Tampa Water Heater Repair | Acme Plumbing",
  altMetaDescription: meta(140),
  why: "Leads with the search term and the city.",
};
const q = { query: "water heater repair tampa" };

describe("validateTitleMeta", () => {
  test("valid draft passes", () => expect(validateTitleMeta(okTM, q)).toEqual([]));
  test("title over 60 rejected", () =>
    expect(validateTitleMeta({ ...okTM, title: "Water heater repair tampa " + "x".repeat(40) }, q)).toContain(
      "Title is 66 characters (max 60)"
    ));
  test("meta under 120 rejected", () =>
    expect(validateTitleMeta({ ...okTM, metaDescription: meta(119) }, q)).toContain("Meta description is 119 characters (120–160)"));
  test("alternative is checked too", () =>
    expect(validateTitleMeta({ ...okTM, altMetaDescription: meta(161) }, q).join()).toMatch(/Alternative meta description is 161/));
  test("em dash rejected", () =>
    expect(validateTitleMeta({ ...okTM, title: "Water Heater Repair Tampa — Acme" }, q).join()).toMatch(/dash/));
  test("search term words must appear", () =>
    expect(validateTitleMeta({ ...okTM, title: "Acme Plumbing", altTitle: "Acme Plumbing Co", metaDescription: meta(150, "Call us. "), altMetaDescription: meta(150, "Call us. ") }, q).join()).toMatch(
      /search term/
    ));
  test("plural forms count as the word", () =>
    expect(validateTitleMeta({ ...okTM, title: "Water Heaters Repaired in Tampa | Acme" }, { query: "water heater" })).toEqual([]));
  test("banned word rejected", () =>
    expect(validateTitleMeta({ ...okTM, metaDescription: meta(150, "Seamless water heater repair in Tampa. ") }, q).join()).toMatch(/seamless/));
  test("UK spelling rejected", () =>
    expect(validateTitleMeta({ ...okTM, title: "Water Heater Repair Tampa | Favourite" }, q).join()).toMatch(/favorite/));
});

const facts: Facts = { businessName: "Acme Plumbing", phone: "(813) 555-0199", address: "1 Main St, Tampa, FL", website: "https://acme.com", hours: null };
const lb = (extra: Record<string, unknown> = {}): SchemaDraft => ({
  jsonLd: {
    "@context": "https://schema.org",
    "@type": "Plumber",
    name: "Acme Plumbing",
    telephone: "+1 813-555-0199",
    url: "https://acme.com/",
    ...extra,
  },
  notes: "",
  missingFacts: [],
});

describe("validateSchemaDraft", () => {
  test("valid LocalBusiness passes", () => expect(validateSchemaDraft(lb(), facts)).toEqual([]));
  test("aggregateRating anywhere rejected", () =>
    expect(validateSchemaDraft(lb({ department: { "@type": "Plumber", aggregateRating: { ratingValue: 5 } } }), facts).join()).toMatch(
      /aggregateRating/
    ));
  test("review rejected", () => expect(validateSchemaDraft(lb({ review: [] }), facts).join()).toMatch(/review/));
  test("phone must match the client", () =>
    expect(validateSchemaDraft(lb({ telephone: "(813) 555-0100" }), facts).join()).toMatch(/telephone/));
  test("opening hours without a source rejected", () =>
    expect(validateSchemaDraft(lb({ openingHours: "Mo-Fr 08:00-17:00" }), facts).join()).toMatch(/hours/));
  test("opening hours allowed when the client states them", () =>
    expect(validateSchemaDraft(lb({ openingHours: "Mo-Fr 08:00-17:00" }), { ...facts, hours: "Mon–Fri 8–5" })).toEqual([]));
  test("FAQPage and HowTo rejected", () => {
    expect(validateSchemaDraft({ ...lb(), jsonLd: { "@context": "https://schema.org", "@type": "FAQPage" } }, facts).join()).toMatch(/FAQPage/);
    expect(validateSchemaDraft({ ...lb(), jsonLd: { "@context": "https://schema.org", "@type": "HowTo" } }, facts).join()).toMatch(/HowTo/);
  });
  test("wrong business name rejected", () =>
    expect(validateSchemaDraft(lb({ name: "Best Plumber Tampa" }), facts).join()).toMatch(/name/));
  test("relative URL and placeholders rejected", () => {
    expect(validateSchemaDraft(lb({ url: "/contact" }), facts).join()).toMatch(/absolute/);
    expect(validateSchemaDraft(lb({ email: "[EMAIL]" }), facts).join()).toMatch(/placeholder/);
  });
  test("a phone when the client has none on file is rejected", () =>
    expect(validateSchemaDraft(lb(), { ...facts, phone: null }).join()).toMatch(/telephone/));
  test("an address that isn't the client's is rejected", () => {
    const addr = (streetAddress: string, postalCode = "33601") => lb({ address: { "@type": "PostalAddress", streetAddress, addressLocality: "Tampa", postalCode } });
    expect(validateSchemaDraft(addr("1 Main St"), { ...facts, address: "1 Main St, Tampa, FL 33601" })).toEqual([]);
    expect(validateSchemaDraft(addr("99 Elm Ave"), { ...facts, address: "1 Main St, Tampa, FL 33601" }).join()).toMatch(/streetAddress/);
    expect(validateSchemaDraft(addr("1 Main St", "33999"), { ...facts, address: "1 Main St, Tampa, FL 33601" }).join()).toMatch(/postalCode/);
    expect(validateSchemaDraft(addr("1 Main St"), { ...facts, address: null }).join()).toMatch(/address/);
  });
  test("a url on another site is rejected", () =>
    expect(validateSchemaDraft(lb({ url: "https://othersite.com/" }), facts).join()).toMatch(/url/));
  test("a client website stored without a scheme still matches its own urls", () => {
    expect(validateSchemaDraft(lb(), { ...facts, website: "acme.com" })).toEqual([]);
    expect(validateSchemaDraft(lb({ url: "https://othersite.com/" }), { ...facts, website: "www.acme.com" }).join()).toMatch(/isn't on the client's site/);
  });
  test("a nested provider with the wrong name is rejected", () => {
    const svc: SchemaDraft = {
      jsonLd: { "@context": "https://schema.org", "@type": "Service", serviceType: "Drains", provider: { "@type": "Plumber", name: "Best Plumber Tampa" } },
      notes: "",
      missingFacts: [],
    };
    expect(validateSchemaDraft(svc, facts).join()).toMatch(/name/);
  });
  test("AggregateRating / Review as a type, or a reviews key, are rejected", () => {
    expect(validateSchemaDraft(lb({ rating: { "@type": "AggregateRating", ratingValue: 5 } }), facts).join()).toMatch(/AggregateRating/);
    expect(validateSchemaDraft(lb({ reviews: [{ "@type": "Review" }] }), facts).join()).toMatch(/review/i);
  });
  test("missing @context rejected", () =>
    expect(validateSchemaDraft({ ...lb(), jsonLd: { "@type": "Service", name: "Drains" } }, facts).join()).toMatch(/@context/));
});

const okRefresh: RefreshDraft = {
  diagnosis: "Lost rankings for drain cleaning cost.",
  changes: ["Add a 2026 price range section"],
  sections: [{ heading: "What drain cleaning costs in Tampa", html: "<p>Most jobs run $150 to $350.</p>" }],
  dateAdvice: "update-modified",
  rewriteInstead: false,
  changesMade: [{ section: "Pricing", change: "New section" }],
};

describe("validateRefreshDraft", () => {
  test("valid passes", () => expect(validateRefreshDraft(okRefresh)).toEqual([]));
  test("needs a change and a section", () => {
    expect(validateRefreshDraft({ ...okRefresh, changes: [] }).join()).toMatch(/change/);
    expect(validateRefreshDraft({ ...okRefresh, sections: [] }).join()).toMatch(/section/);
  });
  test("rewrite-instead needs no sections", () =>
    expect(validateRefreshDraft({ ...okRefresh, sections: [], rewriteInstead: true })).toEqual([]));
  test("text rules apply to sections", () =>
    expect(validateRefreshDraft({ ...okRefresh, sections: [{ heading: "Costs", html: "<p>We leverage tools — fast.</p>" }] }).length).toBe(2));
});

describe("siteHost", () => {
  test("reads a scheme-less site as https, drops www and case; junk is empty", () => {
    expect(siteHost("Example.com/path")).toBe("example.com");
    expect(siteHost("https://www.example.com/")).toBe("example.com");
    expect(siteHost("  www.example.com ")).toBe("example.com");
    expect(siteHost("")).toBe("");
    expect(siteHost(null)).toBe("");
    expect(siteHost("http://")).toBe("");
  });
});
