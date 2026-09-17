import { groupByAccount } from "@/lib/gbp/api";

describe("groupByAccount", () => {
  it("groups locations by their parent account", () => {
    const g = groupByAccount([
      "accounts/1/locations/a",
      "accounts/1/locations/b",
      "accounts/2/locations/c",
    ]);
    expect(g.get("accounts/1")).toEqual(["accounts/1/locations/a", "accounts/1/locations/b"]);
    expect(g.get("accounts/2")).toEqual(["accounts/2/locations/c"]);
    expect(g.size).toBe(2);
  });

  it("returns an empty map for no input", () => {
    expect(groupByAccount([]).size).toBe(0);
  });
});
