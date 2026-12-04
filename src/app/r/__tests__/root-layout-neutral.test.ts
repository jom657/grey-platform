// The root layout must not put the platform brand into a client surface's payload (view-source).
jest.mock("next/font/local", () => () => ({ variable: "", className: "" }));
jest.mock("../../globals.css", () => ({}));
jest.mock("@/components/providers", () => ({ Providers: ({ children }: { children: unknown }) => children }));
jest.mock("sonner", () => ({ Toaster: () => null }));
let mark: string | null = null;
jest.mock("next/headers", () => ({ headers: async () => new Headers(mark ? { "x-client-surface": mark } : {}) }));

import { createElement, isValidElement, type ReactNode } from "react";
import RootLayout, { generateMetadata } from "@/app/layout";
import { BrandProvider } from "@/components/shared/brand-context";

const BANNED = /reporting ceo|agency seo|magnet|info@team\.marketing/i;

function findBrand(node: ReactNode): unknown {
  if (!isValidElement(node)) return undefined;
  const el = node as { type: unknown; props: { brand?: unknown; children?: ReactNode } };
  if (el.type === BrandProvider) return el.props.brand;
  const kids = Array.isArray(el.props.children) ? el.props.children : [el.props.children];
  for (const k of kids) {
    const b = findBrand(k as ReactNode);
    if (b) return b;
  }
  return undefined;
}

beforeEach(() => {
  process.env.PLATFORM_NAME = "Reporting CEO";
  process.env.PLATFORM_LOGO_LIGHT_URL = "https://x.test/reporting-ceo.png";
});

describe("root layout on a client surface", () => {
  it("passes a blank brand and no platform metadata", async () => {
    mark = "1";
    const tree = await RootLayout({ children: createElement("div") });
    const brand = findBrand(tree);
    expect(brand).toMatchObject({ name: "", logoLightUrl: null, logoDarkUrl: null });
    expect(JSON.stringify(brand)).not.toMatch(BANNED);
    expect(JSON.stringify(await generateMetadata())).not.toMatch(BANNED);
    expect(await generateMetadata()).toEqual({});
  });

  it("keeps the platform brand everywhere else", async () => {
    mark = null;
    const brand = findBrand(await RootLayout({ children: createElement("div") }));
    expect(brand).toMatchObject({ name: "Reporting CEO" });
    expect((await generateMetadata()).title).toBe("Reporting CEO");
  });

  it("only the exact mark counts", async () => {
    mark = "true";
    expect(findBrand(await RootLayout({ children: createElement("div") }))).toMatchObject({ name: "Reporting CEO" });
  });
});
