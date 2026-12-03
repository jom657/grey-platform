jest.mock("@/lib/gbp/linkage", () => ({ getClientGbpLocations: jest.fn() }));
jest.mock("@/lib/gbp/oauth", () => ({ isGbpConfigured: jest.fn(async () => true), isGbpSetUp: () => true }));

import { getClientGbpLocations } from "@/lib/gbp/linkage";
import { isGbpConfigured } from "@/lib/gbp/oauth";
import { localMapFor, localFooterHtml } from "@/lib/blog/template/map";
import { buildPalette } from "@/lib/blog/template/brand";

const loc = (over: Record<string, unknown> = {}) => ({
  name: "accounts/1/locations/2",
  title: "Acme",
  address: "1 Main St, Tampa, FL",
  placeId: "ChIJ1",
  mapsUri: "https://maps.google.com/?cid=1",
  ...over,
});

beforeEach(() => {
  jest.clearAllMocks();
  process.env.GOOGLE_MAPS_EMBED_API_KEY = "KEY";
  (isGbpConfigured as jest.Mock).mockResolvedValue(true);
});

describe("localMapFor", () => {
  it("builds the Maps Embed URL from the place id", async () => {
    (getClientGbpLocations as jest.Mock).mockResolvedValue([loc()]);
    expect(await localMapFor("cla", "Hyde Park")).toEqual({
      embedUrl: "https://www.google.com/maps/embed/v1/place?key=KEY&q=place_id:ChIJ1",
      mapsUri: "https://maps.google.com/?cid=1",
    });
  });
  it("without a key keeps the Google link only", async () => {
    delete process.env.GOOGLE_MAPS_EMBED_API_KEY;
    (getClientGbpLocations as jest.Mock).mockResolvedValue([loc()]);
    expect(await localMapFor("cla", null)).toEqual({ embedUrl: null, mapsUri: "https://maps.google.com/?cid=1" });
  });
  it("prefers the location whose address mentions the area", async () => {
    (getClientGbpLocations as jest.Mock).mockResolvedValue([
      loc(),
      loc({ name: "b", address: "9 Bay Rd, Hyde Park, Tampa", placeId: "ChIJ2", mapsUri: "https://maps.google.com/?cid=2" }),
    ]);
    expect((await localMapFor("cla", "Hyde Park"))?.mapsUri).toBe("https://maps.google.com/?cid=2");
  });
  it("returns null with no linked location, no maps link, GBP not set up, or a failing API", async () => {
    (getClientGbpLocations as jest.Mock).mockResolvedValue([]);
    expect(await localMapFor("cla", null)).toBeNull();
    (getClientGbpLocations as jest.Mock).mockResolvedValue([loc({ mapsUri: null })]);
    expect(await localMapFor("cla", null)).toBeNull();
    (getClientGbpLocations as jest.Mock).mockRejectedValue(new Error("boom"));
    expect(await localMapFor("cla", null)).toBeNull();
    (isGbpConfigured as jest.Mock).mockResolvedValue(false);
    expect(await localMapFor("cla", null)).toBeNull();
  });
});

describe("localFooterHtml", () => {
  const palette = buildPalette({ accent: "#0066E1", dark: "#181818" });
  it("renders a lazy map iframe and a Find us on Google link", () => {
    const html = localFooterHtml({ embedUrl: "https://www.google.com/maps/embed/v1/place?key=K&q=place_id:X", mapsUri: "https://maps.google.com/?cid=1" }, palette, "Acme & Sons");
    expect(html).toContain('<iframe src="https://www.google.com/maps/embed/v1/place?key=K&amp;q=place_id:X"');
    expect(html).toContain('loading="lazy"');
    expect(html).toContain('title="Map of Acme &amp; Sons"');
    expect(html).toContain('href="https://maps.google.com/?cid=1" target="_blank" rel="noopener"');
    expect(html).toContain("Find us on Google");
    expect(html).not.toMatch(/[–—]/);
  });
  it("renders the link alone without an embed URL", () => {
    const html = localFooterHtml({ embedUrl: null, mapsUri: "https://maps.google.com/?cid=1" }, palette, "Acme");
    expect(html).not.toContain("<iframe");
    expect(html).toContain("Find us on Google");
  });
});
