jest.mock("@/lib/prisma", () => ({ __esModule: true, default: { photoCandidate: { findMany: jest.fn() } } }));
jest.mock("@/lib/gbp/api", () => ({ listMedia: jest.fn() }));
jest.mock("@/lib/photos/image", () => ({
  ...jest.requireActual("@/lib/photos/image"),
  dHash: jest.fn().mockResolvedValue("ffffffffffffffff"),
}));

import prisma from "@/lib/prisma";
import { listMedia } from "@/lib/gbp/api";
import { findDuplicate, __resetCompareCache } from "@/lib/photos/compare";

const db = prisma as unknown as { photoCandidate: { findMany: jest.Mock } };

beforeEach(() => {
  jest.clearAllMocks();
  __resetCompareCache();
});

it("flags a near match against a pending/published candidate", async () => {
  db.photoCandidate.findMany.mockResolvedValue([{ dHash: "fffffffffffffff0" }]);
  (listMedia as jest.Mock).mockResolvedValue([]);
  expect(await findDuplicate("cla", "ffffffffffffffff", "loc")).toEqual({ kind: "candidate", distance: 4 });
});

it("flags a near match against a live GBP photo (hashes cached per client)", async () => {
  db.photoCandidate.findMany.mockResolvedValue([]);
  (listMedia as jest.Mock).mockResolvedValue([{ name: "m", googleUrl: null, thumbnailUrl: "https://t" }]);
  const f = jest.spyOn(global, "fetch").mockImplementation(async () => new Response(Buffer.from("x")));
  expect(await findDuplicate("cla", "ffffffffffffffff", "loc")).toEqual({ kind: "gbp", distance: 0 });
  await findDuplicate("cla", "0000000000000000", "loc");
  expect(listMedia).toHaveBeenCalledTimes(1);
  f.mockRestore();
});

it("returns null when nothing is close", async () => {
  db.photoCandidate.findMany.mockResolvedValue([{ dHash: "0000000000000000" }]);
  (listMedia as jest.Mock).mockResolvedValue([]);
  expect(await findDuplicate("cla", "ffffffffffffffff", "loc")).toBeNull();
});
