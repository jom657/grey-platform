import { auditSchema } from "@/lib/seo-autopilot/schema-audit";
import type { PageHead } from "@/lib/seo-autopilot/page-reader";

const head = (p: Partial<PageHead> = {}): PageHead => ({
  title: "T",
  metaDescription: null,
  jsonLd: [],
  jsonLdErrors: [],
  noindex: false,
  canonical: null,
  plugin: null,
  hasQa: false,
  contentHash: "h",
  text: "",
  ...p,
});

test("home without LocalBusiness → missing", () => {
  expect(auditSchema({ pageUrl: "https://a.com/", kind: "home", head: head() })).toEqual({
    pageUrl: "https://a.com/",
    kind: "home",
    missing: ["LocalBusiness"],
    invalid: [],
  });
});

test("a LocalBusiness subtype inside @graph satisfies home", () => {
  const h = head({ jsonLd: [{ "@context": "https://schema.org", "@graph": [{ "@type": "Plumber" }, { "@type": "WebSite" }] }] });
  expect(auditSchema({ pageUrl: "https://a.com/", kind: "home", head: h })).toBeNull();
});

test("array @type counts", () => {
  const h = head({ jsonLd: [{ "@context": "https://schema.org", "@type": ["Organization", "LocalBusiness"] }] });
  expect(auditSchema({ pageUrl: "https://a.com/contact", kind: "contact", head: h })).toBeNull();
});

test("service page needs Service or LocalBusiness", () => {
  expect(auditSchema({ pageUrl: "https://a.com/drains", kind: "service", head: head() })!.missing).toEqual(["Service"]);
  const ok = head({ jsonLd: [{ "@context": "https://schema.org", "@type": "Service" }] });
  expect(auditSchema({ pageUrl: "https://a.com/drains", kind: "service", head: ok })).toBeNull();
});

test("broken and incomplete blocks are reported as invalid", () => {
  const h = head({
    jsonLd: [{ "@context": "https://schema.org", "@type": "LocalBusiness" }, { "@type": "Thing" }],
    jsonLdErrors: ["Unreadable JSON-LD block: x"],
  });
  const gap = auditSchema({ pageUrl: "https://a.com/", kind: "home", head: h });
  expect(gap!.missing).toEqual([]);
  expect(gap!.invalid).toEqual(["Unreadable JSON-LD block: x", "A JSON-LD block has no @context"]);
});

test("'other' pages are ignored", () => {
  expect(auditSchema({ pageUrl: "https://a.com/blog/x", kind: "other", head: head() })).toBeNull();
});
