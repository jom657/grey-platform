const requireAdmin = jest.fn();
jest.mock("@/lib/agents/auth", () => ({ requireAdmin }));
const revalidatePath = jest.fn();
jest.mock("next/cache", () => ({ revalidatePath }));
const createTeamKey = jest.fn(async () => ({ id: "k1", key: "tmk_secret" }));
const revokeTeamKey = jest.fn(async () => undefined);
jest.mock("@/lib/team-mcp/keys", () => ({ createTeamKey, revokeTeamKey }));
const findMany = jest.fn();
const prismaMock = { agency: { findMany } };
jest.mock("@/lib/prisma", () => ({ __esModule: true, default: prismaMock, prisma: prismaMock }));

import { createTeamAgentKey, revokeTeamAgentKey } from "../team-agent-keys";

const DENIED = { ok: false, error: "Only admins can manage agent keys" };

beforeEach(() => {
  jest.clearAllMocks();
  requireAdmin.mockResolvedValue({ userId: "u1", role: "ADMIN" });
  findMany.mockImplementation(async ({ where }: { where: { id: { in: string[] } } }) => where.id.in.map((id) => ({ id })));
});

describe("createTeamAgentKey", () => {
  it("refuses a non-admin", async () => {
    requireAdmin.mockRejectedValue(new Error("Forbidden"));
    expect(await createTeamAgentKey("n", [])).toEqual(DENIED);
    expect(createTeamKey).not.toHaveBeenCalled();
  });

  it("creates the key with a trimmed name and de-duplicated agencies, and revalidates", async () => {
    const r = await createTeamAgentKey("  Hermes  ", ["a1", "a1", "a2"]);
    expect(r).toEqual({ ok: true, key: "tmk_secret" });
    expect(createTeamKey).toHaveBeenCalledWith("Hermes", ["a1", "a2"], "u1");
    expect(revalidatePath).toHaveBeenCalledWith("/admin/agencies");
  });

  it("refuses an unknown agency id", async () => {
    findMany.mockResolvedValue([{ id: "a1" }]);
    const r = await createTeamAgentKey("n", ["a1", "nope"]);
    expect(r.ok).toBe(false);
    expect(createTeamKey).not.toHaveBeenCalled();
  });

  it("refuses an empty or over-long name", async () => {
    expect((await createTeamAgentKey("   ", [])).ok).toBe(false);
    expect((await createTeamAgentKey("x".repeat(81), [])).ok).toBe(false);
    expect(createTeamKey).not.toHaveBeenCalled();
  });
});

describe("revokeTeamAgentKey", () => {
  it("refuses a non-admin", async () => {
    requireAdmin.mockRejectedValue(new Error("Forbidden"));
    expect(await revokeTeamAgentKey("k1")).toEqual(DENIED);
    expect(revokeTeamKey).not.toHaveBeenCalled();
  });

  it("revokes and revalidates", async () => {
    expect(await revokeTeamAgentKey("k1")).toEqual({ ok: true });
    expect(revokeTeamKey).toHaveBeenCalledWith("k1");
    expect(revalidatePath).toHaveBeenCalledWith("/admin/agencies");
  });
});
