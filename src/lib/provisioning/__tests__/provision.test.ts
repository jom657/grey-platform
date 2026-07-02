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
jest.mock("@/lib/google-drive", () => ({ copyDriveFolderTree: jest.fn() }));

import prisma from "@/lib/prisma";
import { createSubproject } from "@/lib/subprojects/create";
import { copyDriveFolderTree } from "@/lib/google-drive";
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
  (copyDriveFolderTree as jest.Mock).mockResolvedValue({ folderId: "new", filesCopied: 3 });

  const res = await provisionProject("p1");

  expect(createSubproject).toHaveBeenCalledTimes(2);
  expect(createSubproject).toHaveBeenCalledWith(
    expect.objectContaining({ projectId: "p1", name: "Board One", templateId: "t1" }),
  );
  expect(copyDriveFolderTree).toHaveBeenCalledWith("src_folder", "drive_p1");
  expect(m.clientService.update).toHaveBeenCalledWith(expect.objectContaining({ where: { id: "svc1" } }));
  expect(res.boardsCreated).toBe(2);
  expect(res.drivesCopied).toBe(1);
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
  expect(copyDriveFolderTree).not.toHaveBeenCalled(); // no drive folder on project
  expect(res.boardsCreated).toBe(0);
  expect(m.clientService.update).toHaveBeenCalled(); // still stamped provisionedAt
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
