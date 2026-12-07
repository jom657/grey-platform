jest.mock("../client", () => ({ dfsPost: jest.fn() }));
import { dfsPost } from "../client";
import { fetchMapsPoint, locateBusiness } from "../maps";

const post = dfsPost as jest.Mock;
beforeEach(() => post.mockReset());

const ok = (items: unknown[]) => ({ tasks: [{ status_code: 20000, result: [{ items }] }] });

describe("fetchMapsPoint", () => {
  it("posts the exact body and returns items", async () => {
    post.mockResolvedValue(ok([{ type: "maps_search", rank_group: 1 }]));
    const items = await fetchMapsPoint("plumber", 40.1234567, -75.1);
    expect(post).toHaveBeenCalledWith("/v3/serp/google/maps/live/advanced", [
      { keyword: "plumber", location_coordinate: "40.1234567,-75.1,15z", language_code: "en", device: "mobile", depth: 20 },
    ]);
    expect(items).toEqual([{ type: "maps_search", rank_group: 1 }]);
  });
  it("throws on a task-level error", async () => {
    post.mockResolvedValue({ tasks: [{ status_code: 40501, status_message: "bad" }] });
    await expect(fetchMapsPoint("x", 1, 2)).rejects.toThrow(/40501/);
  });
  it("returns [] when the result has no items", async () => {
    post.mockResolvedValue({ tasks: [{ status_code: 20000, result: null }] });
    expect(await fetchMapsPoint("x", 1, 2)).toEqual([]);
  });
});

describe("locateBusiness", () => {
  it("looks up by place id and maps fields", async () => {
    post.mockResolvedValue(ok([{ title: "Acme", address: "1 Main", latitude: 40.1, longitude: -75.2, place_id: "abc", cid: "99" }]));
    const r = await locateBusiness({ placeId: "abc" });
    expect(post).toHaveBeenCalledWith("/v3/business_data/google/my_business_info/live", [
      { keyword: "place_id:abc", location_code: 2840, language_code: "en" },
    ]);
    expect(r).toEqual({ title: "Acme", address: "1 Main", lat: 40.1, lng: -75.2, placeId: "abc", cid: "99" });
  });
  it("falls back to the Maps SERP when my_business_info throws", async () => {
    post.mockRejectedValueOnce(new Error("not available on your plan")).mockResolvedValueOnce(
      ok([{ type: "maps_search", title: "Acme", address: "1 Main", latitude: 1, longitude: 2, place_id: "p", cid: "c" }]),
    );
    const r = await locateBusiness({ query: "acme plumbing philly" });
    expect(post.mock.calls[1][0]).toBe("/v3/serp/google/maps/live/advanced");
    expect(post.mock.calls[1][1][0]).toMatchObject({ keyword: "acme plumbing philly", location_code: 2840 });
    expect(r).toMatchObject({ title: "Acme", lat: 1, lng: 2, placeId: "p" });
  });
  it("returns null when nothing is found", async () => {
    post.mockResolvedValue(ok([]));
    expect(await locateBusiness({ query: "nothing" })).toBeNull();
  });
  it("returns null with no input", async () => {
    expect(await locateBusiness({})).toBeNull();
    expect(post).not.toHaveBeenCalled();
  });
});
