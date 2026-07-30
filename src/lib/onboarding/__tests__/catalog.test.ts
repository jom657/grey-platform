import {
  SERVICE_ORDER,
  getPackages,
  resolvePackageLabel,
  formatServicePrice,
  resolveSteps,
  resolveStepGroups,
} from "@/lib/onboarding/catalog";

describe("service catalog (packages)", () => {
  it("orders SEO, WEB, WEB_OWEN, ADS", () => {
    expect(SERVICE_ORDER).toEqual(["SEO", "WEB", "WEB_OWEN", "ADS"]);
  });

  it("exposes packages per code", () => {
    expect(getPackages("SEO").map((p) => p.key)).toEqual([
      "foundation",
      "maps-domination",
      "omni-presence",
    ]);
    expect(getPackages("ADS").map((p) => p.key)).toEqual([
      "local-service-ads",
      "pay-per-click",
      "bing-ads",
      "facebook-ads",
    ]);
  });

  it("formats numeric monthly + one-time prices", () => {
    expect(formatServicePrice("SEO", "foundation")).toBe("$397/mo");
    expect(formatServicePrice("WEB", "web-design")).toBe("$2,497");
  });

  it("formats non-numeric ADS packages via priceLabel", () => {
    expect(formatServicePrice("ADS", "local-service-ads")).toBe(
      "Included — no separate fee",
    );
  });

  it("resolves package label", () => {
    expect(resolvePackageLabel("SEO", "omni-presence")).toBe("Omni Presence");
    expect(resolvePackageLabel("SEO", null)).toBe(null);
  });

  it("ADS pay-per-click pulls PPC steps; local-service-ads pulls LSA steps", () => {
    const ppc = resolveSteps([{ code: "ADS", packageKey: "pay-per-click" }]).map((s) => s.key);
    expect(ppc).toContain("ppc-campaign");
    expect(ppc).not.toContain("lsa");
    const lsa = resolveSteps([{ code: "ADS", packageKey: "local-service-ads" }]).map((s) => s.key);
    expect(lsa).toContain("lsa");
    expect(lsa).not.toContain("ppc-campaign");
  });

  it("SEO packages gate modules by tier", () => {
    const foundation = resolveSteps([{ code: "SEO", packageKey: "foundation" }]).map((s) => s.key);
    const omni = resolveSteps([{ code: "SEO", packageKey: "omni-presence" }]).map((s) => s.key);
    // Foundation gets GBP Verification but not the Omni-only modules.
    expect(foundation).toContain("gbp-verification");
    expect(foundation).not.toContain("website-seo");
    expect(foundation).not.toContain("ai-seo");
    // Omni Presence gets Website SEO + AI SEO + Social, not GBP Verification.
    expect(omni).toContain("website-seo");
    expect(omni).toContain("ai-seo");
    expect(omni).toContain("social-media");
    expect(omni).not.toContain("gbp-verification");
  });

  it("WEB steps are gated by package (Web Design full; Brand Story lean)", () => {
    const design = resolveSteps([{ code: "WEB", packageKey: "web-design" }]).map((s) => s.key);
    const story = resolveSteps([{ code: "WEB", packageKey: "brand-story" }]).map((s) => s.key);
    expect(design).toContain("web-design-build");
    expect(design).toContain("web-content");
    // Brand Story asks only the story step — not the full site build.
    expect(story).toContain("web-story");
    expect(story).not.toContain("web-design-build");
    expect(story).not.toContain("web-content");
  });

  it("ADS Bing/Facebook packages pull their platform steps + shared setup", () => {
    const bing = resolveSteps([{ code: "ADS", packageKey: "bing-ads" }]).map((s) => s.key);
    expect(bing).toContain("ads-shared-setup");
    expect(bing).toContain("bing-ads");
    expect(bing).not.toContain("facebook-ads");
    const fb = resolveSteps([{ code: "ADS", packageKey: "facebook-ads" }]).map((s) => s.key);
    expect(fb).toContain("facebook-ads");
    expect(fb).not.toContain("bing-ads");
  });

  it("groups attribute package steps to the service group", () => {
    const groups = resolveStepGroups([{ code: "ADS", packageKey: "pay-per-click" }]);
    const ads = groups.find((g) => g.key === "ADS");
    expect(ads?.steps.some((s) => s.key === "ppc-campaign")).toBe(true);
  });
});
