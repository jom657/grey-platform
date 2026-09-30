jest.mock("@/lib/auth", () => ({ auth: jest.fn() }));
jest.mock("@/lib/agents/auth", () => ({
  requireAdmin: jest.fn().mockResolvedValue({ userId: "u1", role: "ADMIN" }),
  requireAdminOrManager: jest.fn(),
}));
jest.mock("next/cache", () => ({ revalidatePath: jest.fn() }));
jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: { projectOverview: { findMany: jest.fn(), update: jest.fn() } },
}));
jest.mock("@/lib/vault/rows", () => ({ vaultCredentialRows: jest.fn() }));
jest.mock("@/lib/vault/bridge", () => ({}));
jest.mock("@/lib/vault/audit", () => ({ recordVaultAudit: jest.fn() }));

import prisma from "@/lib/prisma";
import { vaultCredentialRows } from "@/lib/vault/rows";
import { moveAllCredentialsToVault, countLegacyPasswords } from "@/actions/vault";

const db = prisma as unknown as { projectOverview: { findMany: jest.Mock; update: jest.Mock } };
const env = process.env;

const overviews = () => [
  {
    projectId: "p1",
    sectionData: JSON.stringify({ allLogins: [{ _id: "a", password: "x" }], keywords: [] }),
    project: { name: "A", clientAccountId: "c1" },
  },
  {
    projectId: "p2",
    sectionData: JSON.stringify({ socialMediaAudit: [{ platform: "FB", password: "y" }] }),
    project: { name: "B", clientAccountId: null },
  },
  {
    projectId: "p3",
    sectionData: JSON.stringify({ allLogins: [{ _id: "b", password: "", vaultItemId: "v" }] }),
    project: { name: "C", clientAccountId: "c3" },
  },
];

beforeEach(() => {
  jest.clearAllMocks();
  process.env = { ...env, VAULT_BRIDGE_URL: "https://b", VAULT_BRIDGE_TOKEN: "t" };
  db.projectOverview.findMany.mockResolvedValue(overviews());
});
afterEach(() => {
  process.env = env;
});

it("counts legacy passwords", async () => {
  expect(await countLegacyPasswords()).toEqual({ projects: 2, passwords: 2 });
});

it("moves legacy rows per project and skips projects without a client", async () => {
  (vaultCredentialRows as jest.Mock).mockImplementation(async ({ incoming }) =>
    incoming.map((r: Record<string, string>) => ({ ...r, password: "", vaultItemId: "new" }))
  );
  const res = await moveAllCredentialsToVault();
  expect(res).toEqual({ projects: 1, moved: 1, skipped: [{ projectId: "p2", name: "B", reason: "No linked client" }] });
  expect(vaultCredentialRows).toHaveBeenCalledTimes(1);
  const saved = JSON.parse(db.projectOverview.update.mock.calls[0][0].data.sectionData);
  expect(saved.allLogins[0]).toEqual({ _id: "a", password: "", vaultItemId: "new" });
  expect(saved.keywords).toEqual([]);
});

it("reports a per-project failure without stopping the batch", async () => {
  db.projectOverview.findMany.mockResolvedValue([overviews()[0], { ...overviews()[0], projectId: "p9", project: { name: "Z", clientAccountId: "c9" } }]);
  (vaultCredentialRows as jest.Mock)
    .mockRejectedValueOnce(new Error("bridge down"))
    .mockImplementationOnce(async ({ incoming }) => incoming.map((r: Record<string, string>) => ({ ...r, password: "", vaultItemId: "n" })));
  const res = await moveAllCredentialsToVault();
  expect(res.moved).toBe(1);
  expect(res.skipped).toEqual([{ projectId: "p1", name: "A", reason: "bridge down" }]);
});

it("refuses when the vault isn't configured", async () => {
  delete process.env.VAULT_BRIDGE_URL;
  expect((await moveAllCredentialsToVault()).moved).toBe(0);
  expect(vaultCredentialRows).not.toHaveBeenCalled();
});
