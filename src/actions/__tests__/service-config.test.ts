jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: { servicePackageConfig: { findMany: jest.fn(), upsert: jest.fn() } },
}));
jest.mock("@/lib/agents/auth", () => ({ requireAdminOrManager: jest.fn() }));
jest.mock("next/cache", () => ({ revalidatePath: jest.fn() }));
jest.mock("@/lib/onboarding/load-catalog", () => {
  const { buildCatalogFromConstants } = jest.requireActual("@/lib/onboarding/catalog");
  return { loadCatalog: jest.fn(async () => buildCatalogFromConstants()) };
});

import prisma from "@/lib/prisma";
import { requireAdminOrManager } from "@/lib/agents/auth";
import { listServicePackageConfigs, upsertServicePackageConfig } from "@/actions/service-config";

const mAny = prisma as unknown as {
  servicePackageConfig: { findMany: jest.Mock; upsert: jest.Mock };
};

beforeEach(() => {
  jest.clearAllMocks();
  (requireAdminOrManager as jest.Mock).mockResolvedValue({ userId: "u1", role: "ADMIN" });
});

it("keys configs by CODE:packageKey", async () => {
  mAny.servicePackageConfig.findMany.mockResolvedValue([
    { code: "PACKAGES", packageKey: "omni-presence", templateIds: ["t1", "t2"], driveTemplateFolderId: "d1" },
  ]);
  const res = await listServicePackageConfigs();
  expect(res["PACKAGES:omni-presence"]).toEqual({ templateIds: ["t1", "t2"], driveTemplateFolderId: "d1" });
});

it("rejects an unknown package", async () => {
  const res = await upsertServicePackageConfig({ code: "SEO", packageKey: "nope", templateIds: [], driveTemplateUrl: null });
  expect(res.ok).toBe(false);
  expect(mAny.servicePackageConfig.upsert).not.toHaveBeenCalled();
});

it("no longer writes a Drive template on upsert (the platform creates folders, drive.file)", async () => {
  mAny.servicePackageConfig.upsert.mockResolvedValue({});
  const res = await upsertServicePackageConfig({
    code: "PACKAGES",
    packageKey: "foundation",
    templateIds: ["t1"],
    driveTemplateUrl: "https://drive.google.com/drive/folders/1AbcABCdefDEFghiGHIjklJKLmnoMNO12",
  });
  expect(res.ok).toBe(true);
  const arg = mAny.servicePackageConfig.upsert.mock.calls[0][0];
  expect(arg.create).not.toHaveProperty("driveTemplateFolderId");
  expect(arg.update).not.toHaveProperty("driveTemplateFolderId");
  expect(arg.create.templateIds).toEqual(["t1"]);
  expect(arg.where).toEqual({ code_packageKey: { code: "PACKAGES", packageKey: "foundation" } });
});
