jest.mock("@/lib/auth", () => ({ auth: jest.fn() }));
jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: {
    user: { findUnique: jest.fn() },
    project: { findUnique: jest.fn() },
    projectOverview: { findUnique: jest.fn() },
    vaultCollection: { findUnique: jest.fn() },
    overviewCredential: { findUnique: jest.fn() },
  },
}));
jest.mock("@/lib/vault/bridge", () => ({ revealClientPassword: jest.fn() }));
jest.mock("@/lib/vault/audit", () => ({ recordVaultAudit: jest.fn() }));
jest.mock("next/cache", () => ({ revalidatePath: jest.fn() }));

import { auth } from "@/lib/auth";
import prisma from "@/lib/prisma";
import { revealClientPassword } from "@/lib/vault/bridge";
import { recordVaultAudit } from "@/lib/vault/audit";
import { __resetRevealLimit } from "@/lib/vault/rate-limit";
import { revealRowPassword, revealCredentialPassword } from "@/actions/vault";

const db = prisma as unknown as Record<string, Record<string, jest.Mock>>;

function asUser(id: string, role: string, opts: { linked: boolean }) {
  (auth as jest.Mock).mockResolvedValue({ user: { id } });
  db.user.findUnique.mockResolvedValue({ role });
  db.project.findUnique.mockResolvedValue({ clientAccountId: "cla", clientUsers: opts.linked ? [{ id }] : [] });
}
function sectionData(sd: Record<string, unknown>) {
  db.projectOverview.findUnique.mockResolvedValue({ sectionData: JSON.stringify(sd) });
}

beforeEach(() => {
  jest.clearAllMocks();
  __resetRevealLimit();
});

it("reveals a vaulted row for a linked client and audits first", async () => {
  asUser("u2", "CLIENT", { linked: true });
  sectionData({ allLogins: [{ _id: "a", password: "", vaultItemId: "v1" }] });
  db.vaultCollection.findUnique.mockResolvedValue({ name: "Clients/X" });
  (revealClientPassword as jest.Mock).mockResolvedValue("s3cret");
  expect(await revealRowPassword("p1", "allLogins", "a")).toEqual({ ok: true, password: "s3cret" });
  expect(revealClientPassword).toHaveBeenCalledWith("v1", "Clients/X");
  expect((recordVaultAudit as jest.Mock).mock.invocationCallOrder[0]).toBeLessThan(
    (revealClientPassword as jest.Mock).mock.invocationCallOrder[0]
  );
  expect(recordVaultAudit).toHaveBeenCalledWith(expect.objectContaining({ action: "REVEAL", role: "CLIENT", rowId: "a" }));
});

it("forbids a CLIENT who isn't linked to the project", async () => {
  asUser("u3", "CLIENT", { linked: false });
  expect(await revealRowPassword("p1", "allLogins", "a")).toEqual({ ok: false, error: "Forbidden" });
});

it("returns a legacy plaintext password (not yet moved) to the team", async () => {
  asUser("u1", "MEMBER", { linked: false });
  sectionData({ allLogins: [{ _id: "a", password: "legacy" }] });
  expect(await revealRowPassword("p1", "allLogins", "a")).toEqual({ ok: true, password: "legacy" });
  expect(revealClientPassword).not.toHaveBeenCalled();
});

it("rejects non-credential sections and unknown rows", async () => {
  asUser("u1", "ADMIN", { linked: false });
  sectionData({ allLogins: [] });
  expect(await revealRowPassword("p1", "keywords", "a")).toEqual({ ok: false, error: "Not a credential section" });
  expect(await revealRowPassword("p1", "allLogins", "zzz")).toEqual({ ok: false, error: "Credential not found" });
});

it("rate-limits at 20 per hour", async () => {
  asUser("u1", "ADMIN", { linked: false });
  sectionData({ allLogins: [{ _id: "a", password: "legacy" }] });
  for (let i = 0; i < 20; i++) await revealRowPassword("p1", "allLogins", "a");
  expect(await revealRowPassword("p1", "allLogins", "a")).toEqual({ ok: false, error: expect.stringMatching(/Too many reveals/) });
});

it("rejects signed-out callers", async () => {
  (auth as jest.Mock).mockResolvedValue(null);
  expect(await revealRowPassword("p1", "allLogins", "a")).toEqual({ ok: false, error: "Unauthorized" });
});

it("reveals a vaulted OverviewCredential", async () => {
  asUser("u1", "MANAGER", { linked: false });
  db.overviewCredential.findUnique.mockResolvedValue({ password: null, vaultItemId: "v2", overview: { projectId: "p1" } });
  db.vaultCollection.findUnique.mockResolvedValue({ name: "Clients/X" });
  (revealClientPassword as jest.Mock).mockResolvedValue("pw");
  expect(await revealCredentialPassword("c1")).toEqual({ ok: true, password: "pw" });
});
