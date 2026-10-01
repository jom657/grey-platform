jest.mock("@/lib/dataforseo/client", () => ({ dfsPost: jest.fn() }));
import { dfsPost } from "@/lib/dataforseo/client";
import { locationNameFor, parseOrganicItems, fetchOrganicTop10 } from "@/lib/blog/research/serp";

beforeEach(() => jest.clearAllMocks());

it("builds a DataForSEO location_name from a service area", () => {
  expect(locationNameFor("Tampa, FL")).toBe("Tampa,Florida,United States");
  expect(locationNameFor("Coeur d'Alene, Idaho")).toBe("Coeur d'Alene,Idaho,United States");
  expect(locationNameFor("North Idaho")).toBeNull();
  expect(locationNameFor(null)).toBeNull();
});

it("keeps organic items only, in rank order, top 10", () => {
  const items = [
    { type: "local_pack", rank_group: 1, domain: "x.com" },
    ...Array.from({ length: 12 }, (_, i) => ({ type: "organic", rank_group: 12 - i, domain: `d${12 - i}.com`, title: "t", url: `https://d${12 - i}.com/` })),
  ];
  const rows = parseOrganicItems(items);
  expect(rows).toHaveLength(10);
  expect(rows[0]).toEqual({ position: 1, domain: "d1.com", title: "t", url: "https://d1.com/" });
});

it("falls back to the US when the city location is rejected", async () => {
  (dfsPost as jest.Mock)
    .mockResolvedValueOnce({ tasks: [{ status_code: 40501, status_message: "Invalid Field: 'location_name'." }] })
    .mockResolvedValueOnce({ tasks: [{ status_code: 20000, result: [{ items: [{ type: "organic", rank_group: 1, domain: "a.com", title: "A", url: "https://a.com/" }] }] }] });
  const out = await fetchOrganicTop10("roof leak", "Nowhere,Florida,United States");
  expect(out.location).toBe("United States");
  expect(out.rows).toHaveLength(1);
  expect((dfsPost as jest.Mock).mock.calls[1][1][0]).toMatchObject({ keyword: "roof leak", location_code: 2840, depth: 10 });
});

it("uses the city when DataForSEO accepts it", async () => {
  (dfsPost as jest.Mock).mockResolvedValueOnce({ tasks: [{ status_code: 20000, result: [{ items: [] }] }] });
  const out = await fetchOrganicTop10("roof leak", "Mesa,Arizona,United States");
  expect(out.location).toBe("Mesa,Arizona,United States");
  expect((dfsPost as jest.Mock).mock.calls[0][1][0]).toMatchObject({ location_name: "Mesa,Arizona,United States" });
});
