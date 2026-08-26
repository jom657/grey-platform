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
jest.mock("@/lib/google-drive", () => ({ copyDriveFolderTreeIfAbsent: jest.fn() }));

import prisma from "@/lib/prisma";
import { createSubproject } from "@/lib/subprojects/create";
import { copyDriveFolderTreeIfAbsent } from "@/lib/google-drive";
import { provisionProject } from "@/lib/provisioning/provision";

const m = prisma as unknown as Record<string, Record<string, jest.Mock>>;
beforeEach(() => jest.clearAllMocks());

it("creates deduped boards + copies drive, then stamps provisionedAt", async () => {
  m.project.findUnique.mockResolvedValue({ id: "p1", googleDriveFolderId: "drive_p1", clientAccountId: "ca1" });
  m.clientService.findMany.mockResolvedValue([{ id: "svc1", code: "SEO", packageKey: "omni-presence" }]);
  m.servicePackageConfig.findMany.mockResolvedValue([
    { code: "SEO", packageKey: "omni-presence", templateIds: ["t1", "t2"], driveTemplateFolderId: "src_folder" },
  ]);
  m.subproject.findMany.mockResolvedValue([]); // no existing boards
  m.projectTemplate.findMany.mockResolvedValue([
    { id: "t1", name: "Board One" },
    { id: "t2", name: "Board Two" },
  ]);
  (createSubproject as jest.Mock).mockResolvedValue({ subprojectId: "sp", tasksCreated: 0 });
  (copyDriveFolderTreeIfAbsent as jest.Mock).mockResolvedValue({ folderId: "new", filesCopied: 3, alreadyExisted: false });

  const res = await provisionProject("p1");

  expect(createSubproject).toHaveBeenCalledTimes(2);
  expect(createSubproject).toHaveBeenCalledWith(
    expect.objectContaining({ projectId: "p1", name: "Board One", templateId: "t1" }),
  );
  expect(copyDriveFolderTreeIfAbsent).toHaveBeenCalledWith("src_folder", "drive_p1");
  expect(m.clientService.update).toHaveBeenCalledWith(expect.objectContaining({ where: { id: "svc1" } }));
  expect(res.boardsCreated).toBe(2);
  expect(res.drivesCopied).toBe(1);
});

it("does NOT stamp provisionedAt when the Drive folder is missing (stays retryable)", async () => {
  m.project.findUnique.mockResolvedValue({ id: "p1", googleDriveFolderId: null, clientAccountId: "ca1" });
  m.clientService.findMany.mockResolvedValue([{ id: "svc1", code: "SEO", packageKey: "foundation" }]);
  m.servicePackageConfig.findMany.mockResolvedValue([
    { code: "SEO", packageKey: "foundation", templateIds: ["t1"], driveTemplateFolderId: "src_folder" },
  ]);
  m.subproject.findMany.mockResolvedValue([]);
  m.projectTemplate.findMany.mockResolvedValue([{ id: "t1", name: "Board One" }]);
  (createSubproject as jest.Mock).mockResolvedValue({ subprojectId: "sp", tasksCreated: 0 });

  const res = await provisionProject("p1");

  expect(res.boardsCreated).toBe(1); // board still created
  expect(m.clientService.update).not.toHaveBeenCalled(); // but NOT stamped — Drive pending
});

it("re-run after Drive template already copied does not copy again or duplicate boards", async () => {
  m.project.findUnique.mockResolvedValue({ id: "p1", googleDriveFolderId: "drive_p1", clientAccountId: "ca1" });
  m.clientService.findMany.mockResolvedValue([{ id: "svc1", code: "SEO", packageKey: "foundation" }]);
  m.servicePackageConfig.findMany.mockResolvedValue([
    { code: "SEO", packageKey: "foundation", templateIds: ["t1"], driveTemplateFolderId: "src_folder" },
  ]);
  m.subproject.findMany.mockResolvedValue([{ name: "Board One" }]); // board already there
  m.projectTemplate.findMany.mockResolvedValue([{ id: "t1", name: "Board One" }]);
  // Drive says the folder already exists in the destination.
  (copyDriveFolderTreeIfAbsent as jest.Mock).mockResolvedValue({ folderId: "existing", filesCopied: 0, alreadyExisted: true });

  const res = await provisionProject("p1");

  expect(createSubproject).not.toHaveBeenCalled(); // no duplicate board
  expect(res.boardsCreated).toBe(0);
  expect(res.drivesCopied).toBe(0); // nothing re-copied
  expect(m.clientService.update).toHaveBeenCalledWith(expect.objectContaining({ where: { id: "svc1" } })); // now fully done → stamped
});

it("skips a board whose name already exists as a subproject", async () => {
  m.project.findUnique.mockResolvedValue({ id: "p1", googleDriveFolderId: null, clientAccountId: "ca1" });
  m.clientService.findMany.mockResolvedValue([{ id: "svc1", code: "SEO", packageKey: "foundation" }]);
  m.servicePackageConfig.findMany.mockResolvedValue([
    { code: "SEO", packageKey: "foundation", templateIds: ["t1"], driveTemplateFolderId: null },
  ]);
  m.subproject.findMany.mockResolvedValue([{ name: "Board One" }]); // already there
  m.projectTemplate.findMany.mockResolvedValue([{ id: "t1", name: "Board One" }]);

  const res = await provisionProject("p1");
  expect(createSubproject).not.toHaveBeenCalled();
  expect(copyDriveFolderTreeIfAbsent).not.toHaveBeenCalled(); // no drive folder on project
  expect(res.boardsCreated).toBe(0);
  // Board already present + no Drive template configured → fully done → stamped.
  expect(m.clientService.update).toHaveBeenCalled();
});

it("does nothing when no unprovisioned services", async () => {
  m.project.findUnique.mockResolvedValue({ id: "p1", googleDriveFolderId: "d", clientAccountId: "ca1" });
  m.clientService.findMany.mockResolvedValue([]);
  const res = await provisionProject("p1");
  expect(res.boardsCreated).toBe(0);
  expect(createSubproject).not.toHaveBeenCalled();
});

it("does nothing for an internal project (no client)", async () => {
  m.project.findUnique.mockResolvedValue({ id: "p1", googleDriveFolderId: "d", clientAccountId: null });
  const res = await provisionProject("p1");
  expect(res.boardsCreated).toBe(0);
  expect(m.clientService.findMany).not.toHaveBeenCalled();
});

it("with codes filter, only queries the given services", async () => {
  m.project.findUnique.mockResolvedValue({ id: "p1", googleDriveFolderId: null, clientAccountId: "ca1" });
  m.clientService.findMany.mockResolvedValue([]); // return value irrelevant; we assert the WHERE
  await provisionProject("p1", { codes: ["SEO"] as never });
  expect(m.clientService.findMany).toHaveBeenCalledWith(
    expect.objectContaining({
      where: { clientAccountId: "ca1", provisionedAt: null, code: { in: ["SEO"] } },
    }),
  );
});
