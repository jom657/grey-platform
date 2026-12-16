import { brandForAgency, getPlatformBrand, getPlatformLockup, houseBrandName } from "@/lib/platform/brand";

const ENV = { ...process.env };
afterEach(() => {
  process.env = { ...ENV };
});

describe("getPlatformBrand", () => {
  it("reads the platform identity from env", () => {
    process.env.PLATFORM_NAME = "Acme Platform";
    process.env.PLATFORM_URL = "https://app.acme.test";
    process.env.PLATFORM_LOGO_LIGHT_URL = "https://cdn.test/light.png";
    process.env.PLATFORM_LOGO_DARK_URL = "https://cdn.test/dark.png";
    process.env.PLATFORM_SUPPORT_EMAIL = "help@acme.test";
    expect(getPlatformBrand()).toEqual({
      name: "Acme Platform",
      url: "https://app.acme.test",
      logoLightUrl: "https://cdn.test/light.png",
      logoDarkUrl: "https://cdn.test/dark.png",
      supportEmail: "help@acme.test",
    });
  });

  it("falls back to a neutral name and no logos when unset", () => {
    for (const k of ["PLATFORM_NAME", "PLATFORM_URL", "PLATFORM_LOGO_LIGHT_URL", "PLATFORM_LOGO_DARK_URL", "PLATFORM_SUPPORT_EMAIL"]) {
      delete process.env[k];
    }
    process.env.NEXT_PUBLIC_APP_URL = "http://localhost:3000";
    const b = getPlatformBrand();
    expect(b.name).toBe("Client Portal");
    expect(b.url).toBe("http://localhost:3000");
    expect(b.logoLightUrl).toBeNull();
    expect(b.logoDarkUrl).toBeNull();
    expect(b.supportEmail).toBeNull();
  });

  it("treats a blank PLATFORM_NAME as unset", () => {
    process.env.PLATFORM_NAME = "   ";
    expect(getPlatformBrand().name).toBe("Client Portal");
  });
});

describe("getPlatformLockup (built-in logo)", () => {
  it("is used when no logo URL is set, and never reaches agency or client brands", () => {
    delete process.env.PLATFORM_LOGO_LIGHT_URL;
    delete process.env.PLATFORM_LOGO_DARK_URL;
    expect(getPlatformLockup()).not.toBeNull();
    expect(brandForAgency(null).logoUrl).toBeNull();
    expect(brandForAgency({ brandName: "Acme SEO", logoUrl: null }).logoUrl).toBeNull();
  });

  it("gives way to a configured logo URL", () => {
    process.env.PLATFORM_LOGO_DARK_URL = "https://cdn.test/dark.png";
    expect(getPlatformLockup()).toBeNull();
  });
});

describe("brandForAgency", () => {
  it("uses the platform brand when there is no agency", () => {
    process.env.PLATFORM_NAME = "Acme Platform";
    process.env.PLATFORM_LOGO_LIGHT_URL = "https://cdn.test/light.png";
    expect(brandForAgency(null)).toEqual({ name: "Acme Platform", logoUrl: "https://cdn.test/light.png" });
  });

  it("uses the agency's brand when set", () => {
    expect(brandForAgency({ brandName: "Acme SEO", logoUrl: null })).toEqual({ name: "Acme SEO", logoUrl: null });
  });

  it("falls back to the platform name when the agency's brand name is blank", () => {
    process.env.PLATFORM_NAME = "Acme Platform";
    expect(brandForAgency({ brandName: " ", logoUrl: "https://cdn.test/a.png" })).toEqual({
      name: "Acme Platform",
      logoUrl: "https://cdn.test/a.png",
    });
  });
});

describe("houseBrandName (what Magnet's own clients see)", () => {
  it("comes from HOUSE_SENDER_NAME", () => {
    process.env.HOUSE_SENDER_NAME = "House Co";
    expect(houseBrandName()).toBe("House Co");
  });

  it("defaults to Magnet's name, kept in this one file", () => {
    delete process.env.HOUSE_SENDER_NAME;
    expect(houseBrandName()).toBe("Magnet Marketing");
  });
});

describe("house name never ships to agency-facing pages", () => {
  // The root layout wraps /portal, /start and /client-login: it must not put
  // houseBrandName() into the client-side brand context (it would be in the
  // page data). Since the operator console final review (I4) the dashboard
  // layout doesn't either: the team sees the platform name, never "Magnet".
  const fs = jest.requireActual("fs") as typeof import("fs");
  const path = jest.requireActual("path") as typeof import("path");
  const root = fs.readFileSync(path.join(__dirname, "..", "..", "..", "app", "layout.tsx"), "utf8");
  const dashboard = fs.readFileSync(path.join(__dirname, "..", "..", "..", "app", "(dashboard)", "layout.tsx"), "utf8");

  it("the root layout doesn't use houseBrandName", () => {
    expect(root).not.toMatch(/houseBrandName/);
  });

  it("the dashboard layout doesn't put the house name on team screens", () => {
    expect(dashboard).not.toMatch(/houseBrandName/);
  });
});
