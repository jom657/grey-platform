import {
  SERVICE_ORDER,
  getPackages,
  resolvePackageLabel,
  formatServicePrice,
  resolveSteps,
  resolveStepGroups,
} from "@/lib/onboarding/catalog";

describe("service catalog (packages)", () => {
  it("has exactly SEO, WEB, ADS in order", () => {
    expect(SERVICE_ORDER).toEqual(["SEO", "WEB", "ADS"]);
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

  it("SEO packages all share one form (no package-specific steps)", () => {
    const a = resolveSteps([{ code: "SEO", packageKey: "foundation" }]).map((s) => s.key);
    const b = resolveSteps([{ code: "SEO", packageKey: "omni-presence" }]).map((s) => s.key);
    expect(a).toEqual(b);
  });

  it("groups attribute package steps to the service group", () => {
    const groups = resolveStepGroups([{ code: "ADS", packageKey: "pay-per-click" }]);
    const ads = groups.find((g) => g.key === "ADS");
    expect(ads?.steps.some((s) => s.key === "ppc-campaign")).toBe(true);
  });
});
