/**
 * @jest-environment node
 */
// B3 review: the team can release a client's inactive, never-loaded id so its real
// owner can add it. Team roles only.
jest.mock("next/cache", () => ({ revalidatePath: jest.fn() }));
jest.mock("@/lib/agents/auth", () => ({ requireAdminOrManager: jest.fn(async () => ({ userId: "u", role: "MEMBER" })) }));
jest.mock("@/lib/platform/data-source-ids", () => {
  const actual = jest.requireActual("@/lib/platform/data-source-ids");
  return { ...actual, releaseDataSourceId: jest.fn(), externalIdHasData: jest.fn(async () => false) };
});

import { requireAdminOrManager } from "@/lib/agents/auth";
import { DataSourceIdReleaseError, externalIdHasData, releaseDataSourceId } from "@/lib/platform/data-source-ids";
import { releaseDataSourceIdAction } from "../data-source-release";

const release = releaseDataSourceId as jest.Mock;

beforeEach(() => jest.clearAllMocks());

it("requires a team role and releases with the data check", async () => {
  release.mockImplementation(async (_c, _s, _id, hasData: (k: number, id: string) => Promise<boolean>) => {
    await hasData(7, "1110000001");
  });
  expect(await releaseDataSourceIdAction("c_b", "GOOGLE_ADS", "111-000-0001")).toEqual({ ok: true });
  expect(requireAdminOrManager).toHaveBeenCalled();
  expect(release).toHaveBeenCalledWith("c_b", "GOOGLE_ADS", "111-000-0001", expect.any(Function));
  expect(externalIdHasData).toHaveBeenCalledWith("GOOGLE_ADS", 7, "1110000001");
});

it("a non-team caller is refused before anything happens", async () => {
  (requireAdminOrManager as jest.Mock).mockRejectedValueOnce(new Error("Forbidden: internal team role required"));
  await expect(releaseDataSourceIdAction("c_b", "GOOGLE_ADS", "1")).rejects.toThrow("Forbidden");
  expect(release).not.toHaveBeenCalled();
});

it("returns the refusal (active, has data, another client's)", async () => {
  release.mockRejectedValue(new DataSourceIdReleaseError("This id has data, so it stays with this client"));
  expect(await releaseDataSourceIdAction("c_b", "GOOGLE_ADS", "1")).toEqual({
    ok: false,
    error: "This id has data, so it stays with this client",
  });
});

it("an unanswerable data check releases nothing", async () => {
  release.mockRejectedValue(new Error("ANALYTICS_READER_URL is not set"));
  jest.spyOn(console, "error").mockImplementation(() => {});
  expect(await releaseDataSourceIdAction("c_b", "GOOGLE_ADS", "1")).toMatchObject({ ok: false });
});

it("refuses an unknown service", async () => {
  expect(await releaseDataSourceIdAction("c_b", "NOPE" as never, "1")).toEqual({ ok: false, error: "Unknown service" });
  expect(release).not.toHaveBeenCalled();
});
