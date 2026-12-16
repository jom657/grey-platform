// Drive helpers with a mocked Drive client and the REAL outbound guard.
const files = { list: jest.fn(), create: jest.fn(), update: jest.fn(), get: jest.fn() };
jest.mock("@/lib/platform/client-drive", () => ({
  getClientDrive: jest.fn(async () => ({ drive: { files } })),
}));
jest.mock("@/lib/prisma", () => ({ __esModule: true, default: {} }));

import { Readable } from "stream";
import { downloadToFile, ensureFolder, renameFolder, trashFile, uploadReplace, uploadStream, GOOGLE_DOC } from "../video/drive";
import { OutboundBlockedError } from "@/lib/platform/outbound";
import { getClientDrive as getClientDriveImport } from "@/lib/platform/client-drive";

const getClientDrive = getClientDriveImport as unknown as jest.Mock;

const owner = { clientAccountId: "c1" };
const DOCX = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
const prevMode = process.env.OUTBOUND_MODE;

beforeEach(() => {
  jest.clearAllMocks();
  files.list.mockResolvedValue({ data: { files: [] } });
  files.create.mockResolvedValue({ data: { id: "new1" } });
  files.update.mockResolvedValue({ data: { id: "upd1" } });
});
afterAll(() => {
  if (prevMode === undefined) delete process.env.OUTBOUND_MODE;
  else process.env.OUTBOUND_MODE = prevMode;
});

describe("uploadReplace with the guard open", () => {
  beforeEach(() => {
    process.env.OUTBOUND_MODE = "live";
  });

  it("convertTo sets the Drive import type on create and returns the Docs url", async () => {
    const r = await uploadReplace("p", "Title", DOCX, Buffer.from("x"), owner, { convertTo: GOOGLE_DOC });
    expect(files.create.mock.calls[0][0].requestBody).toEqual({ name: "Title", parents: ["p"], mimeType: GOOGLE_DOC });
    expect(r).toEqual({ id: "new1", url: "https://docs.google.com/document/d/new1/edit" });
  });

  it("without convertTo it makes a plain file with the Drive view url", async () => {
    const r = await uploadReplace("p", "a.html", "text/html", Buffer.from("x"), owner);
    expect(files.create.mock.calls[0][0].requestBody).toEqual({ name: "a.html", parents: ["p"] });
    expect(r.url).toBe("https://drive.google.com/file/d/new1/view");
  });

  it("fileId updates that file in place and sends the new name", async () => {
    const r = await uploadReplace("p", "New title", DOCX, Buffer.from("x"), owner, { convertTo: GOOGLE_DOC, fileId: "D1" });
    expect(files.list).not.toHaveBeenCalled();
    expect(files.create).not.toHaveBeenCalled();
    const arg = files.update.mock.calls[0][0];
    expect(arg.fileId).toBe("D1");
    expect(arg.requestBody).toEqual({ name: "New title" });
    expect(r.url).toBe("https://docs.google.com/document/d/upd1/edit");
  });
});

describe("uploadStream with the guard open", () => {
  beforeEach(() => {
    process.env.OUTBOUND_MODE = "live";
  });

  it("creates a new file with the stream itself as the media body (never buffered)", async () => {
    const body = Readable.from([Buffer.from("a"), Buffer.from("b")]);
    const r = await uploadStream("p", "site.zip", "application/zip", body, owner);
    const arg = files.create.mock.calls[0][0];
    expect(arg.requestBody).toEqual({ name: "site.zip", parents: ["p"] });
    expect(arg.media.mimeType).toBe("application/zip");
    expect(arg.media.body).toBe(body);
    expect(files.list).not.toHaveBeenCalled();
    expect(r).toEqual({ id: "new1", url: "https://drive.google.com/file/d/new1/view" });
  });

  it("fileId replaces that file in place, keeps its name and restores it from the trash", async () => {
    const body = Readable.from([Buffer.from("a")]);
    const r = await uploadStream("p", "site.zip", "application/zip", body, owner, { fileId: "F1" });
    expect(files.create).not.toHaveBeenCalled();
    const arg = files.update.mock.calls[0][0];
    expect(arg.fileId).toBe("F1");
    expect(arg.requestBody).toEqual({ name: "site.zip", trashed: false });
    expect(arg.media.body).toBe(body);
    expect(r.url).toBe("https://drive.google.com/file/d/upd1/view");
  });

  it("passes the caller's signal as the request option of create and update, and none without one", async () => {
    const ctl = new AbortController();
    await uploadStream("p", "a.zip", "application/zip", Readable.from([Buffer.from("a")]), owner, { signal: ctl.signal });
    await uploadStream("p", "a.zip", "application/zip", Readable.from([Buffer.from("a")]), owner, { fileId: "F1", signal: ctl.signal });
    await uploadStream("p", "a.zip", "application/zip", Readable.from([Buffer.from("a")]), owner);
    expect(files.create.mock.calls[0][1]).toEqual({ signal: ctl.signal });
    expect(files.update.mock.calls[0][1]).toEqual({ signal: ctl.signal });
    expect(files.create.mock.calls[1][1]).toEqual({});
  });
});

describe("with OUTBOUND_MODE=off", () => {
  beforeEach(() => {
    process.env.OUTBOUND_MODE = "off";
  });

  it.each([
    ["uploadReplace", () => uploadReplace("p", "n", "text/html", Buffer.from("x"), owner)],
    ["uploadStream", () => uploadStream("p", "n", "application/zip", Readable.from([Buffer.from("x")]), owner)],
    ["renameFolder", () => renameFolder("f", "n", owner)],
    ["trashFile", () => trashFile("f", owner)],
    ["ensureFolder", () => ensureFolder("p", "n", owner)],
  ])("%s throws OutboundBlockedError and calls no Drive method", async (_n, call) => {
    await expect(call()).rejects.toBeInstanceOf(OutboundBlockedError);
    for (const fn of Object.values(files)) expect(fn).not.toHaveBeenCalled();
  });
});

describe("the agent-deliverable reason under OUTBOUND_MODE=off", () => {
  const prevAgents = process.env.AGENTS;
  beforeEach(() => {
    process.env.OUTBOUND_MODE = "off";
    process.env.AGENTS = "on";
  });
  afterAll(() => {
    if (prevAgents === undefined) delete process.env.AGENTS;
    else process.env.AGENTS = prevAgents;
  });

  it("with AGENTS=on, ensureFolder and uploadReplace pass the guard and hand the reason to the Drive lookup", async () => {
    const reason = { reason: "agent-deliverable" as const };
    await expect(ensureFolder("p", "AI agents", owner, false, reason)).resolves.toBe("new1");
    const r = await uploadReplace("p", "Doc", "text/html", Buffer.from("x"), owner, { convertTo: GOOGLE_DOC, ...reason });
    expect(r.url).toBe("https://docs.google.com/document/d/new1/edit");
    expect(files.create.mock.calls[1][0].requestBody).toEqual({ name: "Doc", parents: ["p"], mimeType: GOOGLE_DOC });
    expect(getClientDrive.mock.calls.every((c) => c[2]?.reason === "agent-deliverable")).toBe(true);
  });

  it("with AGENTS=on, uploadStream and trashFile pass the guard with the reason", async () => {
    const reason = { reason: "agent-deliverable" as const };
    await expect(uploadStream("p", "a.zip", "application/zip", Readable.from([Buffer.from("x")]), owner, reason)).resolves.toEqual({
      id: "new1",
      url: "https://drive.google.com/file/d/new1/view",
    });
    await expect(trashFile("new1", owner, reason)).resolves.toBeUndefined();
    expect(files.update.mock.calls[0][0]).toMatchObject({ fileId: "new1", requestBody: { trashed: true } });
    expect(getClientDrive.mock.calls.every((c) => c[2]?.reason === "agent-deliverable")).toBe(true);
    // Without the reason the trash stays refused, even with AGENTS=on.
    await expect(trashFile("new1", owner)).rejects.toBeInstanceOf(OutboundBlockedError);
  });

  it("without AGENTS=on the reason doesn't open the guard", async () => {
    delete process.env.AGENTS;
    await expect(ensureFolder("p", "n", owner, false, { reason: "agent-deliverable" })).rejects.toBeInstanceOf(OutboundBlockedError);
    await expect(
      uploadReplace("p", "n", "text/html", Buffer.from("x"), owner, { reason: "agent-deliverable" }),
    ).rejects.toBeInstanceOf(OutboundBlockedError);
    await expect(
      uploadStream("p", "n", "application/zip", Readable.from([Buffer.from("x")]), owner, { reason: "agent-deliverable" }),
    ).rejects.toBeInstanceOf(OutboundBlockedError);
    await expect(trashFile("f", owner, { reason: "agent-deliverable" })).rejects.toBeInstanceOf(OutboundBlockedError);
    for (const fn of Object.values(files)) expect(fn).not.toHaveBeenCalled();
  });
});

describe("downloadToFile", () => {
  it("streams alt=media to the file with the outbound reason, never as a buffer", async () => {
    const { mkdtemp, readFile, rm } = await import("fs/promises");
    const { tmpdir } = await import("os");
    const path = await import("path");
    const dir = await mkdtemp(path.join(tmpdir(), "dl-test-"));
    try {
      files.get.mockResolvedValueOnce({ data: Readable.from([Buffer.from("ab"), Buffer.from("cd")]) });
      const dest = path.join(dir, "out.bin");
      await downloadToFile("F1", owner, dest, { reason: "agent-upload" });
      expect(files.get).toHaveBeenCalledWith({ fileId: "F1", alt: "media", supportsAllDrives: true }, { responseType: "stream" });
      expect(getClientDrive).toHaveBeenCalledWith(owner, "F1", { reason: "agent-upload" });
      expect((await readFile(dest)).toString()).toBe("abcd");
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
