import { normalizePageUrl, classifyPage } from "@/lib/seo-autopilot/urls";

const ctx = { services: ["Water Heater Repair", "Drain Cleaning"], cities: ["Tampa", "St. Petersburg"] };

describe("normalizePageUrl", () => {
  test("drops scheme, www, query, hash and trailing slash", () => {
    expect(normalizePageUrl("http://www.Acme.com/Water-Heater/?utm=x#a")).toBe("https://acme.com/water-heater");
  });
  test("keeps the root slash", () => {
    expect(normalizePageUrl("https://acme.com")).toBe("https://acme.com/");
    expect(normalizePageUrl("https://www.acme.com/")).toBe("https://acme.com/");
  });
  test("a malformed %-escape doesn't throw", () => {
    expect(normalizePageUrl("https://acme.com/100%-guaranteed/")).toBe("https://acme.com/100%-guaranteed");
  });
  test("returns the input trimmed when it isn't a URL", () => {
    expect(normalizePageUrl("  not a url ")).toBe("not a url");
  });
});

describe("classifyPage", () => {
  test("home", () => expect(classifyPage("https://acme.com/", ctx)).toBe("home"));
  test("contact", () => expect(classifyPage("https://acme.com/contact-us", ctx)).toBe("contact"));
  test("service", () => expect(classifyPage("https://acme.com/water-heater-repair", ctx)).toBe("service"));
  test("service + city is a location page", () =>
    expect(classifyPage("https://acme.com/water-heater-repair-tampa", ctx)).toBe("location"));
  test("multi-word city slug", () => expect(classifyPage("https://acme.com/st-petersburg", ctx)).toBe("location"));
  test("other", () => expect(classifyPage("https://acme.com/blog/tips", ctx)).toBe("other"));
});
