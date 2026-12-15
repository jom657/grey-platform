import { createHash } from "node:crypto";

const store: Record<string, { id: string; name: string; keyHash: string; agencyIds: string[]; lastUsedAt: Date | null; revokedAt: Date | null; createdAt: Date }> = {};
const create = jest.fn(async ({ data }: { data: { name: string; keyHash: string; agencyIds: string[]; createdById: string } }) => {
  const row = { id: `k${Object.keys(store).length + 1}`, lastUsedAt: null, revokedAt: null, createdAt: new Date(), ...data };
  store[row.id] = row;
  return row;
});
const findUnique = jest.fn(async ({ where }: { where: { keyHash: string } }) => Object.values(store).find((r) => r.keyHash === where.keyHash) ?? null);
const update = jest.fn(async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => Object.assign(store[where.id], data));
const findMany = jest.fn(async () => Object.values(store));
const prismaMock = { teamAgentKey: { create, findUnique, update, findMany } };
jest.mock("@/lib/prisma", () => ({ __esModule: true, default: prismaMock, prisma: prismaMock }));

import { createTeamKey, listTeamKeys, revokeTeamKey, verifyTeamKey } from "../keys";

beforeEach(() => {
  jest.clearAllMocks();
  for (const k of Object.keys(store)) delete store[k];
});

describe("team keys", () => {
  it("creates a tmk_ key, stores only its hash, and verifies it", async () => {
    const { id, key } = await createTeamKey("Hermes", ["a1"], "u1");
    expect(key.startsWith("tmk_")).toBe(true);
    const data = (create.mock.calls[0] as unknown as [{ data: Record<string, unknown> }])[0].data;
    expect(data.keyHash).toBe(createHash("sha256").update(key).digest("hex"));
    expect("key" in data).toBe(false);
    expect(JSON.stringify(data)).not.toContain(key);
    expect(await verifyTeamKey(`Bearer ${key}`)).toEqual({ id, name: "Hermes", agencyIds: ["a1"] });
  });

  it("accepts any casing of the Bearer scheme", async () => {
    const { key } = await createTeamKey("n", [], "u1");
    expect(await verifyTeamKey(`bearer ${key}`)).not.toBeNull();
    expect(await verifyTeamKey(`BEARER ${key}`)).not.toBeNull();
  });

  it("returns null for a revoked key", async () => {
    const { id, key } = await createTeamKey("n", [], "u1");
    await revokeTeamKey(id);
    expect(await verifyTeamKey(`Bearer ${key}`)).toBeNull();
  });

  it("returns null without a database read for a missing header, wrong scheme or non-tmk_ token", async () => {
    findUnique.mockClear();
    expect(await verifyTeamKey(null)).toBeNull();
    expect(await verifyTeamKey("")).toBeNull();
    expect(await verifyTeamKey("Basic abc")).toBeNull();
    expect(await verifyTeamKey("Bearer")).toBeNull();
    expect(await verifyTeamKey("Bearer sk_live_123")).toBeNull();
    expect(await verifyTeamKey("tmk_abc")).toBeNull();
    expect(findUnique).not.toHaveBeenCalled();
  });

  it("returns null for an unknown tmk_ key", async () => {
    expect(await verifyTeamKey("Bearer tmk_unknown")).toBeNull();
  });

  it("never throws when the lastUsedAt stamp fails", async () => {
    const { key } = await createTeamKey("n", [], "u1");
    update.mockRejectedValueOnce(new Error("db down"));
    await expect(verifyTeamKey(`Bearer ${key}`)).resolves.not.toBeNull();
  });

  it("lists keys with ISO dates and no hash", async () => {
    await createTeamKey("n", ["a1"], "u1");
    const [row] = await listTeamKeys();
    expect(row).toMatchObject({ name: "n", agencyIds: ["a1"], lastUsedAt: null, revokedAt: null });
    expect(typeof row.createdAt).toBe("string");
    expect(JSON.stringify(row)).not.toContain("keyHash");
  });
});
