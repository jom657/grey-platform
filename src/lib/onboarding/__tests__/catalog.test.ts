import {
  SERVICE_ORDER,
  buildCatalogFromConstants,
  getPackages,
  resolvePackageLabel,
  formatServicePrice,
  resolveSteps,
  resolveStepGroups,
} from "@/lib/onboarding/catalog";

const catalog = buildCatalogFromConstants();

describe("service catalog (site-taxonomy groups)", () => {
  it("orders the groups PACKAGES, SEO, ADS, WEB, AUTOMATION, WEB_OWEN", () => {
    expect(SERVICE_ORDER).toEqual(["PACKAGES", "SEO", "ADS", "WEB", "AUTOMATION", "WEB_OWEN"]);
  });

  it("exposes offerings per group", () => {
    expect(getPackages(catalog, "PACKAGES").map((p) => p.key)).toEqual([
      "foundation",
      "maps-domination",
      "omni-presence",
      "brand-foundation",
      "brand-story",
      "logo-design",
    ]);
    expect(getPackages(catalog, "SEO").map((p) => p.key)).toEqual([
      "local-seo",
      "website-seo",
      "ai-seo",
      "gbp-verification",
      "gbp-reinstatement",
    ]);
    expect(getPackages(catalog, "ADS").map((p) => p.key)).toEqual([
      "local-service-ads",
      "google-ads",
      "facebook-ads",
      "bing-ads",
    ]);
    expect(getPackages(catalog, "WEB").map((p) => p.key)).toEqual(["web-design", "social-media", "hosting"]);
    expect(getPackages(catalog, "AUTOMATION").map((p) => p.key)).toEqual([
      "gohighlevel-crm",
      "reputation-management",
    ]);
  });

  it("formats prices with per-offering cadence", () => {
    expect(formatServicePrice(catalog, "PACKAGES", "foundation")).toBe("$397/mo");
    expect(formatServicePrice(catalog, "WEB", "web-design")).toBe("$2,497");
    expect(formatServicePrice(catalog, "WEB", "social-media")).toBe("$997/mo");
    expect(formatServicePrice(catalog, "ADS", "local-service-ads")).toBe("Included — no separate fee");
    expect(formatServicePrice(catalog, "SEO", "gbp-verification")).toBe("Custom — quoted");
  });

  it("resolves offering labels", () => {
    expect(resolvePackageLabel(catalog, "PACKAGES", "omni-presence")).toBe("Omni Presence");
    expect(resolvePackageLabel(catalog, "SEO", "local-seo")).toBe("Local SEO");
    expect(resolvePackageLabel(catalog, "SEO", null)).toBe(null);
  });

  it("à-la-carte: each offering contributes only its own steps", () => {
    const gbpVerify = resolveSteps(catalog, [{ code: "SEO", packageKey: "gbp-verification" }]).map((s) => s.key);
    expect(gbpVerify).toContain("gbp-verification");
    expect(gbpVerify).not.toContain("website-seo");
    expect(gbpVerify).not.toContain("ppc-campaign");
    expect(gbpVerify).not.toContain("web-design-build");
  });

  it("à-la-carte: a client can hold several offerings in one group", () => {
    const keys = resolveSteps(catalog, [
      { code: "SEO", packageKey: "website-seo" },
      { code: "SEO", packageKey: "gbp-verification" },
    ]).map((s) => s.key);
    expect(keys).toContain("website-seo");
    expect(keys).toContain("gbp-verification");
  });

  it("ADS google-ads pulls PPC steps; local-service-ads pulls LSA steps", () => {
    const ppc = resolveSteps(catalog, [{ code: "ADS", packageKey: "google-ads" }]).map((s) => s.key);
    expect(ppc).toContain("ppc-campaign");
    expect(ppc).not.toContain("lsa");
    const lsa = resolveSteps(catalog, [{ code: "ADS", packageKey: "local-service-ads" }]).map((s) => s.key);
    expect(lsa).toContain("lsa");
    expect(lsa).not.toContain("ppc-campaign");
  });

  it("ADS Bing/Facebook pull their platform steps + shared setup", () => {
    const bing = resolveSteps(catalog, [{ code: "ADS", packageKey: "bing-ads" }]).map((s) => s.key);
    expect(bing).toContain("ads-shared-setup");
    expect(bing).toContain("bing-ads");
    expect(bing).not.toContain("facebook-ads");
    const fb = resolveSteps(catalog, [{ code: "ADS", packageKey: "facebook-ads" }]).map((s) => s.key);
    expect(fb).toContain("facebook-ads");
    expect(fb).not.toContain("bing-ads");
  });

  it("Marketing Packages bundle multiple modules; Omni is the fullest", () => {
    const foundation = resolveSteps(catalog, [{ code: "PACKAGES", packageKey: "foundation" }]).map((s) => s.key);
    // Foundation = Local SEO + GBP Verification.
    expect(foundation).toContain("local-presence"); // a Local SEO step
    expect(foundation).toContain("gbp-verification");
    expect(foundation).not.toContain("website-seo");

    const omni = resolveSteps(catalog, [{ code: "PACKAGES", packageKey: "omni-presence" }]).map((s) => s.key);
    expect(omni).toContain("website-seo");
    expect(omni).toContain("ai-seo");
    expect(omni).toContain("social-media");
    expect(omni).toContain("web-design-build"); // Web Design is bundled into Omni
  });

  it("WEB offerings ask only their own steps", () => {
    const design = resolveSteps(catalog, [{ code: "WEB", packageKey: "web-design" }]).map((s) => s.key);
    expect(design).toContain("web-design-build");
    expect(design).toContain("web-content");
    const social = resolveSteps(catalog, [{ code: "WEB", packageKey: "social-media" }]).map((s) => s.key);
    expect(social).toContain("social-media");
    expect(social).not.toContain("web-design-build");
  });

  it("AUTOMATION offerings resolve their steps", () => {
    const crm = resolveSteps(catalog, [{ code: "AUTOMATION", packageKey: "gohighlevel-crm" }]).map((s) => s.key);
    expect(crm).toContain("gohighlevel-crm");
    const rep = resolveSteps(catalog, [{ code: "AUTOMATION", packageKey: "reputation-management" }]).map((s) => s.key);
    expect(rep).toContain("reputation-management");
  });

  it("groups attribute offering steps to their group", () => {
    const groups = resolveStepGroups(catalog, [{ code: "ADS", packageKey: "google-ads" }]);
    const ads = groups.find((g) => g.key === "ADS");
    expect(ads?.steps.some((s) => s.key === "ppc-campaign")).toBe(true);
  });
});
