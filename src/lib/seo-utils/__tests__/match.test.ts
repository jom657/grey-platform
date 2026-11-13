import { suggestGridLink, type MatchClient } from "@/lib/seo-utils/match";
import type { BridgeGridReport } from "@/lib/seo-utils/types";

const report = (name: string, placeId: string | null = null): BridgeGridReport => ({
  id: 1,
  name,
  placeId,
  centerLat: 0,
  centerLng: 0,
  gridSize: 9,
  spacing: 3,
  unit: "miles",
  schedule: "monthly",
  keywords: [],
  latestSnapshotAt: null,
});

const clients: MatchClient[] = [
  { id: "believe", name: "Believe Plumbing", placeIds: ["ChIJ-believe"] },
  { id: "other", name: "Other Co", placeIds: ["ChIJ-other"] },
];

it("matches by Google place id first", () => {
  expect(suggestGridLink(report("Something else entirely", "ChIJ-other"), clients)).toEqual({ clientAccountId: "other", reason: "place_id" });
});

it("falls back to the business name before the first comma", () => {
  expect(suggestGridLink(report("Believe Plumbing, West Prairie Avenue, Hayden, ID, USA"), clients)).toEqual({
    clientAccountId: "believe",
    reason: "name",
  });
});

it("ignores LLC / Inc and punctuation when comparing names", () => {
  expect(suggestGridLink(report("Believe Plumbing LLC."), clients)?.clientAccountId).toBe("believe");
});

it("returns null when two clients share the normalised name", () => {
  const twins = [...clients, { id: "twin", name: "Believe Plumbing Inc", placeIds: [] }];
  expect(suggestGridLink(report("Believe Plumbing, Hayden"), twins)).toBeNull();
});

it("returns null when nothing matches", () => {
  expect(suggestGridLink(report("20665 S 191st Wy, Queen Creek, AZ 85142"), clients)).toBeNull();
});
