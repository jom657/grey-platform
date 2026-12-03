/**
 * @jest-environment node
 */
// "Create platform folder": a project whose Drive folder the login can't see
// (made by hand, drive.file) keeps its link until the team clicks the button,
// which builds the platform's own tree and relinks. Team roles only.
const requireAdminOrManager = jest.fn();
jest.mock("@/lib/agents/auth", () => ({ requireAdminOrManager: () => requireAdminOrManager() }));
const ensureClientDriveTree = jest.fn();
const projectDriveStatus = jest.fn();
jest.mock("@/lib/provisioning/drive-tree", () => ({
  ensureClientDriveTree: (...a: unknown[]) => ensureClientDriveTree(...a),
  projectDriveStatus: (...a: unknown[]) => projectDriveStatus(...a),
}));
jest.mock("next/cache", () => ({ revalidatePath: jest.fn() }));

import { revalidatePath } from "next/cache";
import { createPlatformDriveFolder, getProjectDriveStatus } from "@/actions/client-drive-folder";

beforeEach(() => {
  jest.clearAllMocks();
  requireAdminOrManager.mockResolvedValue({ userId: "u1", role: "ADMIN" });
});

it("status passes the not-visible message through for the panel", async () => {
  projectDriveStatus.mockResolvedValue({ state: "not_visible", folderId: "f", url: "u", message: "msg", canCreate: true });
  await expect(getProjectDriveStatus("p1")).resolves.toEqual(expect.objectContaining({ state: "not_visible", message: "msg" }));
  expect(requireAdminOrManager).toHaveBeenCalled();
});

it("Create platform folder runs ensureClientDriveTree with relink and refreshes the project", async () => {
  ensureClientDriveTree.mockResolvedValue({ ok: true, folderId: "new", url: "https://drive.google.com/drive/folders/new", account: "platform", created: 9, relinked: true, warnings: [] });
  const r = await createPlatformDriveFolder("p1");
  expect(ensureClientDriveTree).toHaveBeenCalledWith("p1", { relink: true });
  expect(r).toEqual({ ok: true, folderId: "new", url: "https://drive.google.com/drive/folders/new", warnings: [] });
  expect(revalidatePath).toHaveBeenCalledWith("/projects/p1");
});

it("returns the refusal in plain words", async () => {
  ensureClientDriveTree.mockResolvedValue({ ok: false, reason: "no_drive", error: "No Drive login" });
  await expect(createPlatformDriveFolder("p1")).resolves.toEqual({ ok: false, error: "No Drive login" });
});

it("refuses non-team users", async () => {
  requireAdminOrManager.mockRejectedValue(new Error("Forbidden: internal team role required"));
  await expect(createPlatformDriveFolder("p1")).resolves.toEqual({ ok: false, error: "Not allowed" });
  expect(ensureClientDriveTree).not.toHaveBeenCalled();
});
