/**
 * @jest-environment node
 */
jest.mock("next/cache", () => ({ revalidatePath: jest.fn() }));
jest.mock("@/lib/auth", () => ({ auth: jest.fn() }));
jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: { user: { findUnique: jest.fn() }, agency: { findUnique: jest.fn() } },
}));
jest.mock("@/lib/agencies/drive-folders", () => ({ createMissingClientFolders: jest.fn() }));

import { revalidatePath } from "next/cache";
import { auth } from "@/lib/auth";
import prisma from "@/lib/prisma";
import { createMissingClientFolders } from "@/lib/agencies/drive-folders";
import { createMissingDriveFolders } from "../onboarding-drive";

const p = prisma as unknown as Record<string, Record<string, jest.Mock>>;
const run = createMissingClientFolders as jest.Mock;
const role = (r: string) => {
  (auth as jest.Mock).mockResolvedValue({ user: { id: "u1" } });
  p.user.findUnique.mockResolvedValue({ role: r });
};

beforeEach(() => {
  jest.clearAllMocks();
  p.agency.findUnique.mockResolvedValue({ id: "a1" });
  run.mockResolvedValue({ created: 2, createdIds: ["c1", "c2"], failed: [], remaining: 0, stopped: null });
});

it("refuses MEMBER, CLIENT and signed-out callers", async () => {
  role("MEMBER");
  expect((await createMissingDriveFolders("a1")).ok).toBe(false);
  role("CLIENT");
  expect((await createMissingDriveFolders("a1")).ok).toBe(false);
  (auth as jest.Mock).mockResolvedValue(null);
  expect((await createMissingDriveFolders("a1")).ok).toBe(false);
  expect(run).not.toHaveBeenCalled();
});

it("refuses a missing or unknown agency", async () => {
  role("ADMIN");
  expect((await createMissingDriveFolders("")).ok).toBe(false);
  p.agency.findUnique.mockResolvedValue(null);
  expect(await createMissingDriveFolders("nope")).toEqual({ ok: false, error: "Agency not found" });
  expect(run).not.toHaveBeenCalled();
});

it("ADMIN and MANAGER run it for that agency only and the page is refreshed", async () => {
  for (const r of ["ADMIN", "MANAGER"]) {
    role(r);
    expect(await createMissingDriveFolders("a1")).toEqual({ ok: true, created: 2, createdIds: ["c1", "c2"], failed: [], remaining: 0, stopped: null });
  }
  expect(run).toHaveBeenCalledWith("a1", { skipIds: [] });
  expect(revalidatePath).toHaveBeenCalledWith("/admin/agencies");
});

it("passes on the clients to skip, dropping anything that isn't a short string", async () => {
  role("ADMIN");
  await createMissingDriveFolders("a1", ["c1", 5 as never, "", "x".repeat(200), "c2"]);
  expect(run).toHaveBeenCalledWith("a1", { skipIds: ["c1", "c2"] });
});

it("an unexpected failure answers with a plain message", async () => {
  role("ADMIN");
  run.mockRejectedValue(new Error("db down"));
  expect(await createMissingDriveFolders("a1")).toEqual({ ok: false, error: "Couldn't create the folders. Try again." });
});
