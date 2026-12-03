jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: {
    project: { findUnique: jest.fn() },
    clientService: { findMany: jest.fn(), update: jest.fn() },
    servicePackageConfig: { findMany: jest.fn() },
    subproject: { findMany: jest.fn() },
    projectTemplate: { findMany: jest.fn() },
  },
}));
jest.mock("@/lib/subprojects/create", () => ({ createSubproject: jest.fn() }));
jest.mock("@/lib/provisioning/drive-tree", () => ({ ensureClientDriveTree: jest.fn() }));

import prisma from "@/lib/prisma";
import { createSubproject } from "@/lib/subprojects/create";
import { ensureClientDriveTree } from "@/lib/provisioning/drive-tree";
import { provisionProject } from "@/lib/provisioning/provision";

const m = prisma as unknown as Record<string, Record<string, jest.Mock>>;
const tree = ensureClientDriveTree as jest.Mock;
const TREE_OK = { ok: true, folderId: "f", url: "u", account: "platform", created: 10, relinked: false, warnings: [] };

beforeEach(() => {
  jest.clearAllMocks();
  tree.mockResolvedValue(TREE_OK);
});

it("creates deduped boards + the platform Drive tree, then stamps provisionedAt", async () => {
  m.project.findUnique.mockResolvedValue({ id: "p1", googleDriveFolderId: null, clientAccountId: "ca1" });
  m.clientService.findMany.mockResolvedValue([{ id: "svc1", code: "SEO", packageKey: "omni-presence" }]);
  m.servicePackageConfig.findMany.mockResolvedValue([
    // An old hand-made template id is ignored (drive.file can't read it).
    { code: "SEO", packageKey: "omni-presence", templateIds: ["t1", "t2"], driveTemplateFolderId: "src_folder" },
  ]);
  m.subproject.findMany.mockResolvedValue([]);
  m.projectTemplate.findMany.mockResolvedValue([
    { id: "t1", name: "Board One" },
    { id: "t2", name: "Board Two" },
  ]);
  (createSubproject as jest.Mock).mockResolvedValue({ subprojectId: "sp", tasksCreated: 0 });

  const res = await provisionProject("p1");

  expect(createSubproject).toHaveBeenCalledTimes(2);
  expect(tree).toHaveBeenCalledTimes(1);
  expect(tree).toHaveBeenCalledWith("p1");
  expect(m.clientService.update).toHaveBeenCalledWith(expect.objectContaining({ where: { id: "svc1" } }));
  expect(res.boardsCreated).toBe(2);
  expect(res.drivesCopied).toBe(1);
});

it("a re-run with the tree already there counts no new Drive work", async () => {
  m.project.findUnique.mockResolvedValue({ id: "p1", googleDriveFolderId: "f", clientAccountId: "ca1" });
  m.clientService.findMany.mockResolvedValue([{ id: "svc1", code: "SEO", packageKey: "foundation" }]);
  m.servicePackageConfig.findMany.mockResolvedValue([{ code: "SEO", packageKey: "foundation", templateIds: ["t1"], driveTemplateFolderId: null }]);
  m.subproject.findMany.mockResolvedValue([{ name: "Board One" }]);
  m.projectTemplate.findMany.mockResolvedValue([{ id: "t1", name: "Board One" }]);
  tree.mockResolvedValue({ ...TREE_OK, created: 0 });

  const res = await provisionProject("p1");
  expect(createSubproject).not.toHaveBeenCalled();
  expect(res.drivesCopied).toBe(0);
  expect(m.clientService.update).toHaveBeenCalled();
});

it("a Drive API error leaves the service pending (retryable)", async () => {
  m.project.findUnique.mockResolvedValue({ id: "p1", googleDriveFolderId: null, clientAccountId: "ca1" });
  m.clientService.findMany.mockResolvedValue([{ id: "svc1", code: "SEO", packageKey: "foundation" }]);
  m.servicePackageConfig.findMany.mockResolvedValue([{ code: "SEO", packageKey: "foundation", templateIds: ["t1"], driveTemplateFolderId: null }]);
  m.subproject.findMany.mockResolvedValue([]);
  m.projectTemplate.findMany.mockResolvedValue([{ id: "t1", name: "Board One" }]);
  (createSubproject as jest.Mock).mockResolvedValue({ subprojectId: "sp", tasksCreated: 0 });
  tree.mockResolvedValue({ ok: false, reason: "error", error: "Drive did not create the folder" });

  const res = await provisionProject("p1");
  expect(res.boardsCreated).toBe(1);
  expect(res.errors.join(" ")).toContain("Drive did not create the folder");
  expect(m.clientService.update).not.toHaveBeenCalled();
});

it.each(["no_drive", "outbound_off", "not_visible"])("Drive refused (%s): boards still finish, the service is stamped, the reason is reported", async (reason) => {
  m.project.findUnique.mockResolvedValue({ id: "p1", googleDriveFolderId: null, clientAccountId: "ca1" });
  m.clientService.findMany.mockResolvedValue([{ id: "svc1", code: "SEO", packageKey: "foundation" }]);
  m.servicePackageConfig.findMany.mockResolvedValue([{ code: "SEO", packageKey: "foundation", templateIds: [], driveTemplateFolderId: null }]);
  m.subproject.findMany.mockResolvedValue([]);
  m.projectTemplate.findMany.mockResolvedValue([]);
  tree.mockResolvedValue({ ok: false, reason, error: "nope" });

  const res = await provisionProject("p1");
  expect(res.skipped.join(" ")).toContain("Drive folders not created");
  expect(m.clientService.update).toHaveBeenCalled();
});

it("does nothing when no unprovisioned services", async () => {
  m.project.findUnique.mockResolvedValue({ id: "p1", googleDriveFolderId: "d", clientAccountId: "ca1" });
  m.clientService.findMany.mockResolvedValue([]);
  const res = await provisionProject("p1");
  expect(res.boardsCreated).toBe(0);
  expect(createSubproject).not.toHaveBeenCalled();
  expect(tree).not.toHaveBeenCalled();
});

it("does nothing for an internal project (no client)", async () => {
  m.project.findUnique.mockResolvedValue({ id: "p1", googleDriveFolderId: "d", clientAccountId: null });
  const res = await provisionProject("p1");
  expect(res.boardsCreated).toBe(0);
  expect(m.clientService.findMany).not.toHaveBeenCalled();
  expect(tree).not.toHaveBeenCalled();
});

it("with codes filter, only queries the given services", async () => {
  m.project.findUnique.mockResolvedValue({ id: "p1", googleDriveFolderId: null, clientAccountId: "ca1" });
  m.clientService.findMany.mockResolvedValue([]);
  await provisionProject("p1", { codes: ["SEO"] as never });
  expect(m.clientService.findMany).toHaveBeenCalledWith(
    expect.objectContaining({
      where: { clientAccountId: "ca1", provisionedAt: null, code: { in: ["SEO"] } },
    }),
  );
});
