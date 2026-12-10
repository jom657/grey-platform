jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: {
    gbpReviewRecord: { findMany: jest.fn() },
    blogPost: { findMany: jest.fn() },
  },
}));
jest.mock("@/lib/seo-autopilot/gsc-store", () => ({ gscQuery: jest.fn() }));

import prisma from "@/lib/prisma";
import { gscQuery } from "@/lib/seo-autopilot/gsc-store";
import { planLocalPost } from "@/lib/blog/local-context";
import { fetchAreaQueries } from "@/lib/blog/topics";

const db = prisma as unknown as Record<string, Record<string, jest.Mock>>;
const base = {
  clientAccountId: "cla",
  gsc: { agencyKey: 3, clientKey: 7, sourceIds: [3] },
  services: ["Drain Cleaning", "Water Heater"],
  areas: ["Hyde Park", "Ybor City"],
  photos: [{ driveFileId: "p1", name: "IMG_1.jpg", source: "client" as const, folder: "Jobs/Ybor City" }],
  forcedArea: null,
};

beforeEach(() => {
  jest.clearAllMocks();
  db.gbpReviewRecord.findMany.mockResolvedValue([
    { reviewId: "r1", reviewer: "Ann Baker", comment: "Fixed our water heater in Hyde Park the same day." },
  ]);
  db.blogPost.findMany.mockResolvedValue([]);
  (gscQuery as jest.Mock).mockResolvedValue([]);
});

it("picks an area with facts and the service those facts mention", async () => {
  db.blogPost.findMany.mockResolvedValue([
    { localArea: "Ybor City", topic: "Drain Cleaning in Ybor City", title: "Ybor Drains", wpUrl: null, createdAt: new Date("2026-10-01") },
  ]);
  const plan = await planLocalPost(base);
  expect(plan?.area).toBe("Hyde Park");
  expect(plan?.service).toBe("Water Heater");
  expect(plan?.reusedPair).toBe(false);
  expect(plan?.requireDataFact).toBe(true);
  expect(plan?.facts.reviews.map((r) => r.id)).toEqual(["r1"]);
  expect(plan?.recentLocalPosts).toEqual([{ area: "Ybor City", service: "Drain Cleaning", title: "Ybor Drains", url: null }]);
});

it("returns null when no area has any fact", async () => {
  db.gbpReviewRecord.findMany.mockResolvedValue([]);
  expect(await planLocalPost({ ...base, photos: [] })).toBeNull();
});

it("uses a hand-picked area even without facts, and waives the data-fact rule", async () => {
  db.gbpReviewRecord.findMany.mockResolvedValue([]);
  const plan = await planLocalPost({ ...base, photos: [], forcedArea: "Seminole Heights" });
  expect(plan?.area).toBe("Seminole Heights");
  expect(plan?.requireDataFact).toBe(false);
});

it("a hand-picked area that has facts keeps the data-fact rule", async () => {
  const plan = await planLocalPost({ ...base, forcedArea: "Hyde Park" });
  expect(plan?.requireDataFact).toBe(true);
});

it("fetchAreaQueries asks the store for queries containing any area name", async () => {
  (gscQuery as jest.Mock).mockResolvedValueOnce([{ query: "plumber hyde park", impressions: "12", position: "8.04" }]);
  const scope = { agencyKey: 3, clientKey: 7, sourceIds: [3] };
  const rows = await fetchAreaQueries(scope, ["Hyde Park", "Ybor City"]);
  expect(rows).toEqual([{ query: "plumber hyde park", impressions: 12, position: 8 }]);
  const call = (gscQuery as jest.Mock).mock.calls[0];
  expect(call[0]).toBe(scope);
  expect(call[2]).toEqual([["%hyde park%", "%ybor city%"]]);
});
