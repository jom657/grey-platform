/**
 * @jest-environment node
 */
// Agency and client Drive folders are built by the platform's own tree
// (drive-tree.ts, drive.file); drive-folders.ts is a best-effort wrapper:
// null instead of a refusal, never throws into the create paths.
const ensureAgency = jest.fn();
const ensureClientTree = jest.fn();
jest.mock("@/lib/provisioning/drive-tree", () => ({
  ensureAgencyDriveFolder: (...a: unknown[]) => ensureAgency(...a),
  ensureClientDriveTreeForClient: (...a: unknown[]) => ensureClientTree(...a),
}));

import { ensureAgencyDriveFolder, ensureClientDriveFolder, queueClientDriveFolder } from "@/lib/agencies/drive-folders";

beforeEach(() => jest.clearAllMocks());

it("returns the client folder from the platform tree", async () => {
  ensureClientTree.mockResolvedValue({ ok: true, folderId: "client-folder", url: "u", account: "platform", created: 3, relinked: false, warnings: [] });
  expect(await ensureClientDriveFolder("c1")).toBe("client-folder");
  expect(ensureClientTree).toHaveBeenCalledWith("c1");
});

it.each(["no_drive", "outbound_off", "not_visible", "error"])("returns null when the tree is refused (%s)", async (reason) => {
  const warn = jest.spyOn(console, "warn").mockImplementation(() => {});
  ensureClientTree.mockResolvedValue({ ok: false, reason, error: "nope" });
  expect(await ensureClientDriveFolder("c1")).toBeNull();
  warn.mockRestore();
});

it("agency folder delegates", async () => {
  ensureAgency.mockResolvedValue("agency-folder");
  expect(await ensureAgencyDriveFolder("a1")).toBe("agency-folder");
  ensureAgency.mockResolvedValue(null);
  expect(await ensureAgencyDriveFolder("a1")).toBeNull();
});

it("queue never throws into the caller", async () => {
  const err = jest.spyOn(console, "error").mockImplementation(() => {});
  ensureClientTree.mockRejectedValue(new Error("boom"));
  expect(() => queueClientDriveFolder("c1")).not.toThrow();
  await new Promise((r) => setImmediate(r));
  expect(err).toHaveBeenCalled();
  err.mockRestore();
});
