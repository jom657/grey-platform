/**
 * @jest-environment node
 */
import { mapsSerp, organicSerp, matchClient, serpEstimate, type SerpItem } from "../serp-check";
import { GRID_ZOOM } from "@/lib/map-grids/constants";

const fetchMock = jest.fn();
beforeEach(() => {
  fetchMock.mockReset();
  global.fetch = fetchMock as never;
});
const fetchJson = (json: unknown) => fetchMock.mockResolvedValue({ ok: true, status: 200, json: async () => json });
const sentBody = () => JSON.parse(fetchMock.mock.calls[0][1].body);
const item = (domain: string, position: number): SerpItem => ({ position, type: "organic", title: domain, domain, url: `https://${domain}/`, rating: null, reviewsCount: null });
const mapsItem = (title: string, position: number): SerpItem => ({ position, type: "maps_search", title, domain: null, url: null, rating: null, reviewsCount: null });

it("mapsSerp sends a coordinate at the grid zoom", async () => {
  fetchJson({ cost: 0.002, tasks: [{ status_code: 20000, result: [{ items: [{ type: "maps_search", rank_group: 1, title: "A", rating: { value: 4.5, votes_count: 10 } }] }] }] });
  const r = await mapsSerp({ keyword: "roofer", coordinate: { lat: 30.2, lng: -97.7 }, languageCode: "en", device: "mobile", depth: 20 });
  expect(sentBody()[0].location_coordinate).toBe(`30.2,-97.7,${GRID_ZOOM}z`);
  expect(r).toEqual({ costUsd: 0.002, items: [{ position: 1, type: "maps_search", title: "A", domain: null, url: null, rating: 4.5, reviewsCount: 10 }] });
});

it("organicSerp keeps organic, local pack and featured snippet only", async () => {
  fetchJson({ tasks: [{ status_code: 20000, result: [{ items: [{ type: "organic", rank_group: 1, title: "t", domain: "a.test", url: "https://a.test" }, { type: "people_also_ask", rank_group: 2 }, { type: "local_pack", rank_group: 1, title: "L" }] }] }] });
  const r = await organicSerp({ keyword: "k", locationName: "United States", languageCode: "en", device: "desktop", depth: 10 });
  expect(r.items.map((i) => i.type)).toEqual(["organic", "local_pack"]);
  expect(r.costUsd).toBeNull();
  expect(sentBody()[0]).toMatchObject({ location_name: "United States", device: "desktop", depth: 10 });
});

it("matchClient finds the client by domain, subdomain or www, else by maps title", () => {
  expect(matchClient([item("other.test", 1), item("www.acme-roofing.test", 4)], { website: "https://acme-roofing.test/", businessName: "Acme" })?.position).toBe(4);
  expect(matchClient([item("blog.acme-roofing.test", 3)], { website: "acme-roofing.test", businessName: "Acme" })?.position).toBe(3);
  expect(matchClient([item("notacme-roofing.test", 3)], { website: "acme-roofing.test", businessName: "Acme" })).toBeNull();
  expect(matchClient([mapsItem("ACME Roofing, LLC", 2)], { website: null, businessName: "Acme Roofing LLC" })?.position).toBe(2);
  expect(matchClient([item("other.test", 1)], { website: "acme.test", businessName: "Acme" })).toBeNull();
});

it("serpEstimate charges per 10 results", () => {
  expect(serpEstimate(20)).toBeCloseTo(0.004);
  expect(serpEstimate(15)).toBeCloseTo(0.004);
});
