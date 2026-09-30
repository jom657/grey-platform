jest.mock("@/lib/prisma", () => ({ __esModule: true, default: { photoAutomationConfig: { upsert: jest.fn() } } }));
jest.mock("@/lib/agents/security/crypto", () => ({
  encryptKey: (s: string) => `enc:${s}`,
  decryptKey: (s: string) => s.replace(/^enc:/, ""),
}));
jest.mock("@/lib/google-drive", () => ({
  extractFolderIdFromUrl: (u: string) => (/folders\/([\w-]+)/.exec(u)?.[1] ?? null),
}));

import { parseServices, parseGeoPoints, buildConfigPatch, getWpCreds, PhotoConfigError } from "@/lib/photos/config";

const geo = jest.fn(async (city: string) => (city === "Nowhere" ? null : { lat: 1.5, lng: -2.5 }));

describe("photo config", () => {
  it("parses services from the client record", () => {
    expect(parseServices("Garage Door Repair, Spring Replacement\nOpeners; ")).toEqual([
      "Garage Door Repair",
      "Spring Replacement",
      "Openers",
    ]);
    expect(parseServices(null)).toEqual([]);
  });

  it("drops malformed geo points", () => {
    expect(parseGeoPoints([{ city: "Plano", state: "TX", lat: 1, lng: 2 }, { city: "x" }])).toEqual([
      { city: "Plano", state: "TX", lat: 1, lng: 2 },
    ]);
  });

  it("geocodes locations without coordinates and keeps manual ones", async () => {
    const patch = await buildConfigPatch(
      { locations: [{ city: "Plano", state: "tx" }, { city: "Dallas", state: "TX", lat: 32.7, lng: -96.8 }] },
      geo
    );
    expect(patch.geoPoints).toEqual([
      { city: "Plano", state: "TX", lat: 1.5, lng: -2.5 },
      { city: "Dallas", state: "TX", lat: 32.7, lng: -96.8 },
    ]);
  });

  it("rejects an ungeocodable city, a bad maxPerRun, and a non-https WP URL", async () => {
    await expect(buildConfigPatch({ locations: [{ city: "Nowhere", state: "TX" }] }, geo)).rejects.toThrow(PhotoConfigError);
    await expect(buildConfigPatch({ maxPerRun: 20 }, geo)).rejects.toThrow(PhotoConfigError);
    await expect(buildConfigPatch({ wpSiteUrl: "http://x.com" }, geo)).rejects.toThrow(PhotoConfigError);
  });

  it("encrypts the WP password, keeps it when omitted, clears it on empty string", async () => {
    expect((await buildConfigPatch({ wpAppPassword: "abcd efgh" }, geo)).wpAppPasswordEnc).toBe("enc:abcd efgh");
    expect("wpAppPasswordEnc" in (await buildConfigPatch({}, geo))).toBe(false);
    expect((await buildConfigPatch({ wpAppPassword: "" }, geo)).wpAppPasswordEnc).toBeNull();
  });

  it("accepts a Drive folder URL and resets the optimized folder", async () => {
    const patch = await buildConfigPatch({ photosFolder: "https://drive.google.com/drive/folders/1AbC_dEf" }, geo);
    expect(patch.photosFolderId).toBe("1AbC_dEf");
    expect(patch.optimizedFolderId).toBeNull();
  });

  it("returns WP creds only when all three are set", () => {
    const base = { wpSiteUrl: "https://x.com", wpUsername: "u", wpAppPasswordEnc: "enc:p" };
    expect(getWpCreds(base)).toEqual({ siteUrl: "https://x.com", username: "u", appPassword: "p" });
    expect(getWpCreds({ ...base, wpUsername: null })).toBeNull();
  });
});
