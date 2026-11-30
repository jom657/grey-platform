jest.mock("@/lib/photos/context", () => ({ buildRunContext: jest.fn() }));
jest.mock("@/lib/photos/drive", () => ({ fetchPreview: jest.fn().mockResolvedValue(Buffer.from("jpeg")) }));
jest.mock("@/lib/photos/image", () => ({ dHash: jest.fn().mockResolvedValue("abcd") }));
jest.mock("@/lib/photos/compare", () => ({ findDuplicate: jest.fn().mockResolvedValue({ kind: "gbp", distance: 3 }) }));
jest.mock("@/lib/photos/submit", () => {
  class PhotoSubmitError extends Error {}
  return { PhotoSubmitError, submitPhotoBatch: jest.fn() };
});

jest.mock("@/lib/agencies/features", () => ({ featureBlockFor: jest.fn().mockResolvedValue(null) }));

import { featureBlockFor } from "@/lib/agencies/features";
import { buildRunContext } from "@/lib/photos/context";
import { fetchPreview } from "@/lib/photos/drive";
import { submitPhotoBatch, PhotoSubmitError } from "@/lib/photos/submit";
import { contextForPreview, registerPhotoTools } from "@/lib/photos/mcp-tools";

type Result = { content: { type: string; text?: string; data?: string; mimeType?: string }[]; isError?: boolean };
type Handler = (args: Record<string, unknown>) => Promise<Result>;
const handlers: Record<string, Handler> = {};
registerPhotoTools({
  tool: (name: string, _d: string, _s: unknown, h: Handler) => {
    handlers[name] = h;
  },
} as never);

beforeEach(() => jest.clearAllMocks());

it("every photo tool refuses a client whose agency doesn't have Photos", async () => {
  (featureBlockFor as jest.Mock).mockResolvedValue("Kogan LLC doesn't have Photos turned on");
  for (const name of ["photo_run_context", "photo_preview", "photo_submit"]) {
    const r = await handlers[name]({ clientAccountId: "cla-wl", sourceFileId: "f1", picked: [], held: [], rejected: [] });
    expect(r.isError).toBe(true);
    expect(r.content[0].text).toContain("Photos");
  }
  expect(buildRunContext).not.toHaveBeenCalled();
  expect(submitPhotoBatch).not.toHaveBeenCalled();
  expect(featureBlockFor).toHaveBeenCalledWith("cla-wl", ["tool:photos", "automation:photo-optimization"], "Photos");
  (featureBlockFor as jest.Mock).mockResolvedValue(null);
});

it("photo_run_context hides internal folder/location ids", async () => {
  (buildRunContext as jest.Mock).mockResolvedValue({
    blocked: null, clientName: "X", clientSlug: "x", services: ["Repair"],
    geoPoints: [{ city: "Plano", state: "TX", lat: 1, lng: 2 }], maxPerRun: 5, autoPublish: false,
    photosFolderId: "p", optimizedFolderId: "o", gbpLocationName: "loc", candidates: [],
  });
  const body = JSON.parse((await handlers.photo_run_context({ clientAccountId: "cla" })).content[0].text!);
  expect(body.photosFolderId).toBeUndefined();
  expect(body.gbpLocationName).toBeUndefined();
  expect(body.locations).toEqual(["Plano, TX"]);
  expect(body.maxPerRun).toBe(5);
});

it("photo_preview returns an image block plus duplicate info", async () => {
  (buildRunContext as jest.Mock).mockResolvedValue({ blocked: null, gbpLocationName: "loc", candidates: [{ sourceFileId: "f1" }] });
  const res = await handlers.photo_preview({ clientAccountId: "cla-preview", sourceFileId: "f1", size: 2048 });
  expect(fetchPreview).toHaveBeenCalledWith("f1", 2048, { clientAccountId: "cla-preview" });
  expect(res.content[0]).toEqual({ type: "image", data: Buffer.from("jpeg").toString("base64"), mimeType: "image/jpeg" });
  expect(JSON.parse(res.content[1].text!)).toEqual({ dHash: "abcd", duplicateOf: { kind: "gbp", distance: 3 } });
});

it("photo_preview refuses files that aren't current candidates", async () => {
  (buildRunContext as jest.Mock).mockResolvedValue({ blocked: null, gbpLocationName: "loc", candidates: [] });
  const res = await handlers.photo_preview({ clientAccountId: "cla-refuse", sourceFileId: "nope" });
  expect(res.isError).toBe(true);
  expect(fetchPreview).not.toHaveBeenCalled();
});

it("photo_submit maps validation errors to tool errors", async () => {
  (submitPhotoBatch as jest.Mock).mockRejectedValue(new PhotoSubmitError('Unknown city "Austin"'));
  const res = await handlers.photo_submit({ clientAccountId: "cla", picked: [], held: [], rejected: [] });
  expect(res.isError).toBe(true);
  expect(res.content[0].text).toContain("Austin");
});

it("previews reuse the run's context instead of re-walking Drive each time", async () => {
  (buildRunContext as jest.Mock).mockResolvedValue({ blocked: null, gbpLocationName: "loc", candidates: [{ sourceFileId: "f1" }] });
  await handlers.photo_preview({ clientAccountId: "cla-cache", sourceFileId: "f1" });
  await handlers.photo_preview({ clientAccountId: "cla-cache", sourceFileId: "f1", size: 2048 });
  expect(buildRunContext).toHaveBeenCalledTimes(1);
});

it("photo_run_context refreshes the cached context", async () => {
  (buildRunContext as jest.Mock).mockResolvedValue({
    blocked: null, clientName: "X", clientSlug: "x", services: [], geoPoints: [], maxPerRun: 5, autoPublish: false,
    gbpLocationName: "loc", candidates: [{ sourceFileId: "new" }],
  });
  await handlers.photo_run_context({ clientAccountId: "cla-refresh" });
  const res = await handlers.photo_preview({ clientAccountId: "cla-refresh", sourceFileId: "new" });
  expect(res.isError).toBeUndefined();
  expect(buildRunContext).toHaveBeenCalledTimes(1);
});

it("the cached context expires after 10 minutes", async () => {
  (buildRunContext as jest.Mock).mockResolvedValue({ blocked: null, candidates: [] });
  await contextForPreview("cla-ttl", 0);
  await contextForPreview("cla-ttl", 9 * 60_000);
  expect(buildRunContext).toHaveBeenCalledTimes(1);
  await contextForPreview("cla-ttl", 11 * 60_000);
  expect(buildRunContext).toHaveBeenCalledTimes(2);
});
