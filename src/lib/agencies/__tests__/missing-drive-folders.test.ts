/**
 * @jest-environment node
 */
jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: { clientAccount: { findMany: jest.fn(), count: jest.fn() } },
}));
jest.mock("@/lib/provisioning/drive-tree", () => ({
  ensureAgencyDriveFolder: jest.fn(),
  ensureClientDriveTreeForClient: jest.fn(),
}));

import prisma from "@/lib/prisma";
import { ensureClientDriveTreeForClient } from "@/lib/provisioning/drive-tree";
import { MISSING_FOLDER_BATCH, createMissingClientFolders } from "../drive-folders";

const p = prisma as unknown as Record<string, Record<string, jest.Mock>>;
const ensure = ensureClientDriveTreeForClient as jest.Mock;
const client = (id: string) => ({ id, businessName: `Client ${id}` });
const made = { ok: true, folderId: "f", url: "u", account: "platform", created: 6, relinked: false, warnings: [] };

beforeEach(() => {
  jest.clearAllMocks();
  p.clientAccount.findMany.mockResolvedValue([client("c1"), client("c2")]);
  p.clientAccount.count.mockResolvedValue(0);
  ensure.mockResolvedValue(made);
});

it("creates a folder for each of the agency's active clients that has none", async () => {
  const r = await createMissingClientFolders("a1");
  expect(r).toEqual({ created: 2, createdIds: r.createdIds, failed: [], remaining: 0, stopped: null });
  // The row shows these clients as done without waiting for the page to reload.
  expect(r.createdIds).toHaveLength(2);
  expect(ensure.mock.calls.map((c) => c[0])).toEqual(["c1", "c2"]);
});

it("reads only this agency's active clients without a folder (agency B's are never touched)", async () => {
  await createMissingClientFolders("a1");
  const where = p.clientAccount.findMany.mock.calls[0][0].where;
  expect(where).toMatchObject({ agencyId: "a1", status: "ACTIVE" });
  expect(where.OR).toEqual([{ clientDrive: null }, { clientDrive: "" }]);
  expect(p.clientAccount.count.mock.calls[0][0].where).toMatchObject({ agencyId: "a1", status: "ACTIVE" });
});

it("works in small batches and says how many are left", async () => {
  p.clientAccount.count.mockResolvedValue(7);
  const r = await createMissingClientFolders("a1");
  expect(p.clientAccount.findMany.mock.calls[0][0].take).toBe(MISSING_FOLDER_BATCH);
  expect(r.remaining).toBe(7);
});

it("one client's failure is reported by name and doesn't stop the others", async () => {
  ensure.mockResolvedValueOnce({ ok: false, reason: "error", error: "Drive said no" }).mockResolvedValueOnce(made);
  const r = await createMissingClientFolders("a1");
  expect(r.created).toBe(1);
  expect(r.failed).toEqual([{ id: "c1", name: "Client c1", error: "Drive said no" }]);
});

it("a thrown error is caught and reported without the raw message leaking a stack", async () => {
  ensure.mockRejectedValueOnce(new Error("boom")).mockResolvedValueOnce(made);
  const r = await createMissingClientFolders("a1");
  expect(r.failed).toEqual([{ id: "c1", name: "Client c1", error: "boom" }]);
  expect(r.created).toBe(1);
});

it("stops at once when the agency has no working Drive login (every client would fail the same way)", async () => {
  ensure.mockResolvedValue({ ok: false, reason: "no_drive", error: "No Drive account is connected" });
  const r = await createMissingClientFolders("a1");
  expect(ensure).toHaveBeenCalledTimes(1);
  expect(r).toMatchObject({ created: 0, failed: [], stopped: "No Drive account is connected" });
});

it("clients that failed earlier in this run are skipped, so a second pass can't loop on them", async () => {
  await createMissingClientFolders("a1", { skipIds: ["c9", "c8"] });
  expect(p.clientAccount.findMany.mock.calls[0][0].where.id).toEqual({ notIn: ["c9", "c8"] });
  expect(p.clientAccount.count.mock.calls[0][0].where.id).toEqual({ notIn: ["c9", "c8"] });
});
