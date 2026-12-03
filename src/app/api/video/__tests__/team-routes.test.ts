jest.mock("@/lib/role-guards", () => ({ rejectIfClient: jest.fn() }));
jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: { videoVersion: { findUnique: jest.fn() } },
}));
jest.mock("@/lib/video-editor/drive-stream", () => ({
  streamDriveFile: jest.fn(async (id: string, _req: Request, _owner: unknown, opts: { download?: string } = {}) =>
    Response.json({ id, download: opts.download ?? null })
  ),
}));

import prisma from "@/lib/prisma";
import { rejectIfClient } from "@/lib/role-guards";
import { GET as events } from "../runs/[runId]/events/route";
import { GET as stream } from "../versions/[versionId]/stream/route";

const guard = rejectIfClient as jest.Mock;
const db = prisma as unknown as { videoVersion: Record<string, jest.Mock> };
const p = <T extends object>(o: T) => ({ params: Promise.resolve(o) });

beforeEach(() => {
  jest.clearAllMocks();
  db.videoVersion.findUnique.mockResolvedValue({
    id: "v1",
    number: 2,
    kind: "DRAFT",
    driveFileId: "vid",
    thumbDriveFileId: "th",
    contactSheetDriveFileId: null,
    project: { title: "Roof promo" },
  });
});

it("lets MEMBERs follow a run live, not CLIENTs", async () => {
  guard.mockResolvedValue({ ok: true, role: "MEMBER", userId: "u" });
  const ok = await events(new Request("http://x"), p({ runId: "r1" }));
  expect(ok.status).toBe(200);
  expect(ok.headers.get("content-type")).toContain("text/event-stream");
  await ok.body?.cancel();
  guard.mockResolvedValue({ ok: false, error: "Forbidden" });
  expect((await events(new Request("http://x"), p({ runId: "r1" }))).status).toBe(403);
});

it("streams the chosen file of a version, with a download name on request", async () => {
  guard.mockResolvedValue({ ok: true, role: "MEMBER", userId: "u" });
  expect(await (await stream(new Request("http://x/s?f=thumb"), p({ versionId: "v1" }))).json()).toEqual({ id: "th", download: null });
  expect(await (await stream(new Request("http://x/s?f=video&download=1"), p({ versionId: "v1" }))).json()).toEqual({
    id: "vid",
    download: "Roof promo v2 (draft).mp4",
  });
  expect((await stream(new Request("http://x/s?f=sheet"), p({ versionId: "v1" }))).status).toBe(404);
  guard.mockResolvedValue({ ok: false, error: "Forbidden" });
  expect((await stream(new Request("http://x/s?f=video"), p({ versionId: "v1" }))).status).toBe(403);
});
