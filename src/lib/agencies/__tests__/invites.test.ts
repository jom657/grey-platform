/**
 * @jest-environment node
 */
// Agency invites against a small in-memory Prisma: two agencies (A and B),
// single-use hashed links, re-invite, remove, and agencyAuth after removal.
type Row = Record<string, unknown>;

const mockStore: { users: Row[]; invites: Row[]; codes: Row[] } = { users: [], invites: [], codes: [] };
let mockSeq = 0;

function mockMatch(row: Row, where: Row = {}): boolean {
  return Object.entries(where).every(([key, cond]) => {
    const value = row[key];
    if (cond === null) return value === null || value === undefined;
    if (cond instanceof Date) return value instanceof Date && value.getTime() === cond.getTime();
    if (typeof cond === "object") {
      const c = cond as Row;
      if ("equals" in c) {
        return c.mode === "insensitive"
          ? String(value).toLowerCase() === String(c.equals).toLowerCase()
          : value === c.equals;
      }
      if ("gt" in c) return value instanceof Date && value.getTime() > (c.gt as Date).getTime();
      if ("in" in c) return (c.in as unknown[]).includes(value);
      if ("not" in c) return c.not === null ? value !== null && value !== undefined : value !== c.not;
    }
    return value === cond;
  });
}

const mockPick = (row: Row | undefined, select?: Row) => {
  if (!row) return null;
  if (!select) return { ...row };
  return Object.fromEntries(Object.keys(select).map((k) => [k, row[k]]));
};

function mockTable(rows: () => Row[], defaults: () => Row) {
  return {
    findUnique: jest.fn(async ({ where, select }: { where: Row; select?: Row }) =>
      mockPick(rows().find((r) => mockMatch(r, where)), select),
    ),
    findFirst: jest.fn(async ({ where, select }: { where: Row; select?: Row }) =>
      mockPick(rows().find((r) => mockMatch(r, where)), select),
    ),
    findMany: jest.fn(async ({ where, select }: { where?: Row; select?: Row } = {}) =>
      rows().filter((r) => mockMatch(r, where)).map((r) => mockPick(r, select)),
    ),
    count: jest.fn(async ({ where }: { where?: Row } = {}) => rows().filter((r) => mockMatch(r, where)).length),
    create: jest.fn(async ({ data, select }: { data: Row; select?: Row }) => {
      const row = { id: `id${++mockSeq}`, ...defaults(), ...data };
      rows().push(row);
      return mockPick(row, select);
    }),
    update: jest.fn(async ({ where, data, select }: { where: Row; data: Row; select?: Row }) => {
      const row = rows().find((r) => mockMatch(r, where));
      if (!row) throw new Error("not found");
      Object.assign(row, data);
      return mockPick(row, select);
    }),
    updateMany: jest.fn(async ({ where, data }: { where: Row; data: Row }) => {
      const hit = rows().filter((r) => mockMatch(r, where));
      hit.forEach((r) => Object.assign(r, data));
      return { count: hit.length };
    }),
  };
}

const mockPrisma: Record<string, unknown> = {
  user: mockTable(() => mockStore.users, () => ({ isActive: true, agencyId: null, agencyRole: null })),
  agencyInvite: mockTable(() => mockStore.invites, () => ({ usedAt: null, cancelledAt: null, createdAt: new Date() })),
  emailVerificationCode: mockTable(() => mockStore.codes, () => ({ consumedAt: null })),
  agency: {
    findUnique: jest.fn(async ({ where }: { where: Row }) =>
      where.id === "A" ? { brandName: "Kogan Digital" } : where.id === "B" ? { brandName: "Bravo SEO" } : null,
    ),
  },
};
// An interactive transaction rolls the store back when its callback throws, like Postgres.
mockPrisma.$transaction = jest.fn(async (arg: unknown) => {
  if (typeof arg !== "function") return Promise.all(arg as unknown[]);
  const snapshot = (Object.keys(mockStore) as (keyof typeof mockStore)[]).map((k) => [k, mockStore[k].map((r) => ({ ...r }))] as const);
  try {
    return await (arg as (tx: unknown) => unknown)(mockPrisma);
  } catch (e) {
    for (const [k, rows] of snapshot) mockStore[k].splice(0, mockStore[k].length, ...rows);
    throw e;
  }
});

jest.mock("@/lib/prisma", () => ({ __esModule: true, default: mockPrisma, prisma: mockPrisma }));
const mockBaseAuth = jest.fn();
jest.mock("next-auth", () => ({
  __esModule: true,
  default: jest.fn(() => ({ handlers: {}, auth: mockBaseAuth, signIn: jest.fn(), signOut: jest.fn() })),
}));
jest.mock("next-auth/providers/credentials", () => ({ __esModule: true, default: jest.fn((c) => c) }));

import { agencyAuth } from "@/lib/auth";
import { hashSignInToken } from "../sign-in-links";
import {
  INVITE_TTL_MS,
  cancelAgencyInvite,
  claimAgencyInvite,
  createAgencyInvite,
  findAgencyUser,
  agencyOwnsInvite,
  findOpenInvite,
  inviteUrl,
  listAgencyUsers,
  removeAgencyUser,
  resendAgencyInvite,
  setAgencyOwner,
} from "../invites";

const ENV = { ...process.env };
const tokenOf = (url: string) => url.split("/join/")[1];

beforeEach(() => {
  jest.clearAllMocks();
  mockStore.users = [
    { id: "team1", email: "boss@platform.test", role: "ADMIN", isActive: true, agencyId: null, agencyRole: null },
    { id: "client1", email: "client@shop.test", role: "CLIENT", isActive: true, agencyId: null, agencyRole: null },
    { id: "a-owner", email: "owner@a.test", name: "Ann", role: "AGENCY", isActive: true, agencyId: "A", agencyRole: "OWNER" },
    { id: "b-owner", email: "owner@b.test", name: "Bob", role: "AGENCY", isActive: true, agencyId: "B", agencyRole: "OWNER" },
  ];
  mockStore.invites = [];
  mockStore.codes = [];
  process.env.NEXT_PUBLIC_APP_URL = "https://app.test/";
});
afterAll(() => {
  process.env = ENV;
});

describe("inviteUrl", () => {
  it("builds the join link on the app URL", () => {
    expect(inviteUrl("tok")).toBe("https://app.test/join/tok");
  });
});

describe("createAgencyInvite", () => {
  it("creates an inactive STAFF user and stores only the token's hash, for 7 days", async () => {
    const res = await createAgencyInvite("A", { email: " New@A.test ", name: "Nia" }, "a-owner");
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    const user = mockStore.users.find((u) => u.id === res.userId)!;
    expect(user).toMatchObject({ email: "new@a.test", role: "AGENCY", agencyId: "A", agencyRole: "STAFF", isActive: false });
    const token = tokenOf(res.url);
    expect(token.length).toBeGreaterThanOrEqual(32);
    expect(mockStore.invites).toHaveLength(1);
    const invite = mockStore.invites[0];
    expect(invite.tokenHash).toBe(hashSignInToken(token));
    expect(JSON.stringify(mockStore.invites)).not.toContain(token);
    const ttl = (invite.expiresAt as Date).getTime() - Date.now();
    expect(ttl).toBeGreaterThan(INVITE_TTL_MS - 60_000);
    expect(ttl).toBeLessThanOrEqual(INVITE_TTL_MS);
  });

  it.each([
    ["a team address", "boss@platform.test"],
    ["a CLIENT", "CLIENT@shop.test"],
    ["another agency's user", "owner@b.test"],
  ])("refuses %s", async (_label, email) => {
    await expect(createAgencyInvite("A", { email, name: "X" }, "a-owner")).resolves.toEqual({
      ok: false,
      error: "This address is already used on the platform.",
    });
    expect(mockStore.invites).toHaveLength(0);
  });

  it("refuses an active member of the same agency", async () => {
    await expect(createAgencyInvite("A", { email: "owner@a.test", name: "Ann" }, "a-owner")).resolves.toEqual({
      ok: false,
      error: "Already on your team.",
    });
  });

  it("re-invite of a removed user of the same agency reactivates", async () => {
    mockStore.users.push({ id: "a-old", email: "old@a.test", name: "Old", role: "AGENCY", isActive: false, agencyId: "A", agencyRole: "STAFF" });
    const res = await createAgencyInvite("A", { email: "old@a.test", name: "Old" }, "a-owner");
    expect(res).toMatchObject({ ok: true, userId: "a-old" });
    if (!res.ok) return;
    // Not active until the link is used.
    expect(mockStore.users.find((u) => u.id === "a-old")!.isActive).toBe(false);
    await expect(claimAgencyInvite(tokenOf(res.url))).resolves.toEqual({ userId: "a-old", agencyId: "A" });
    expect(mockStore.users.find((u) => u.id === "a-old")!.isActive).toBe(true);
    expect(mockStore.users.filter((u) => u.email === "old@a.test")).toHaveLength(1);
  });

  it("re-invite updates the name to the one entered", async () => {
    mockStore.users.push({ id: "a-old", email: "old@a.test", name: "Old", role: "AGENCY", isActive: false, agencyId: "A", agencyRole: "STAFF" });
    await createAgencyInvite("A", { email: "old@a.test", name: "  Olivia " }, "a-owner");
    expect(mockStore.users.find((u) => u.id === "a-old")!.name).toBe("Olivia");
  });
});

describe("concurrency and errors", () => {
  it("create, resend and remove run Serializable", async () => {
    const first = await createAgencyInvite("A", { email: "new@a.test", name: "Nia" }, "a-owner");
    if (!first.ok) throw new Error("create failed");
    await resendAgencyInvite("A", first.userId, "a-owner");
    await removeAgencyUser("A", first.userId, "a-owner");
    const calls = (mockPrisma.$transaction as jest.Mock).mock.calls;
    expect(calls).toHaveLength(3);
    for (const c of calls) expect(c[1]).toEqual({ isolationLevel: "Serializable" });
  });

  it("a serialization failure (P2034) is a friendly retry for create, resend and remove", async () => {
    const fail = () => Promise.reject(Object.assign(new Error("raw prisma text"), { code: "P2034" }));
    (mockPrisma.$transaction as jest.Mock).mockImplementationOnce(fail);
    await expect(createAgencyInvite("A", { email: "n@a.test", name: "N" }, "a-owner")).resolves.toEqual({ ok: false, error: "Please try again." });
    (mockPrisma.$transaction as jest.Mock).mockImplementationOnce(fail);
    await expect(resendAgencyInvite("A", "a-owner", "a-owner")).resolves.toEqual({ ok: false, error: "Please try again." });
    (mockPrisma.$transaction as jest.Mock).mockImplementationOnce(fail);
    await expect(removeAgencyUser("A", "a-owner", "a-owner")).resolves.toEqual({ ok: false, error: "Please try again." });
  });

  it("a second resend cancels the first resend's link", async () => {
    const first = await createAgencyInvite("A", { email: "new@a.test", name: "Nia" }, "a-owner");
    if (!first.ok) throw new Error("create failed");
    const r1 = await resendAgencyInvite("A", first.userId, "a-owner");
    const r2 = await resendAgencyInvite("A", first.userId, "a-owner");
    if (!r1.ok || !r2.ok) throw new Error("resend failed");
    expect(mockStore.invites.filter((i) => !i.cancelledAt && !i.usedAt)).toHaveLength(1);
    await expect(claimAgencyInvite(tokenOf(r1.url))).resolves.toBeNull();
    await expect(claimAgencyInvite(tokenOf(r2.url))).resolves.toMatchObject({ userId: first.userId });
  });
});

describe("resend and cancel", () => {
  it("resend cancels the previous invite", async () => {
    const first = await createAgencyInvite("A", { email: "new@a.test", name: "Nia" }, "a-owner");
    if (!first.ok) throw new Error("create failed");
    const again = await resendAgencyInvite("A", first.userId, "a-owner");
    if (!again.ok) throw new Error("resend failed");
    expect(again.url).not.toBe(first.url);
    await expect(claimAgencyInvite(tokenOf(first.url))).resolves.toBeNull();
    await expect(claimAgencyInvite(tokenOf(again.url))).resolves.toEqual({ userId: first.userId, agencyId: "A" });
  });

  it("resend refuses another agency's user", async () => {
    const first = await createAgencyInvite("B", { email: "new@b.test", name: "Nia" }, "b-owner");
    if (!first.ok) throw new Error("create failed");
    const res = await resendAgencyInvite("A", first.userId, "a-owner");
    expect(res.ok).toBe(false);
    expect(mockStore.invites.filter((i) => !i.cancelledAt)).toHaveLength(1);
  });

  it("cancel stops the link, and agency B can't cancel agency A's invite", async () => {
    const res = await createAgencyInvite("A", { email: "new@a.test", name: "Nia" }, "a-owner");
    if (!res.ok) throw new Error("create failed");
    const inviteId = mockStore.invites[0].id as string;
    await cancelAgencyInvite("B", inviteId);
    expect(mockStore.invites[0].cancelledAt).toBeNull();
    await cancelAgencyInvite("A", inviteId);
    await expect(claimAgencyInvite(tokenOf(res.url))).resolves.toBeNull();
  });
});

describe("claimAgencyInvite", () => {
  it("works once: the second claim is null", async () => {
    const res = await createAgencyInvite("A", { email: "new@a.test", name: "Nia" }, "a-owner");
    if (!res.ok) throw new Error("create failed");
    const token = tokenOf(res.url);
    await expect(claimAgencyInvite(token)).resolves.toEqual({ userId: res.userId, agencyId: "A" });
    await expect(claimAgencyInvite(token)).resolves.toBeNull();
  });

  it("is null after expiresAt", async () => {
    const res = await createAgencyInvite("A", { email: "new@a.test", name: "Nia" }, "a-owner");
    if (!res.ok) throw new Error("create failed");
    await expect(claimAgencyInvite(tokenOf(res.url), Date.now() + INVITE_TTL_MS + 1000)).resolves.toBeNull();
    expect(mockStore.users.find((u) => u.id === res.userId)!.isActive).toBe(false);
  });

  it("a failed activation rolls the claim back: the invite stays usable", async () => {
    const res = await createAgencyInvite("A", { email: "new@a.test", name: "Nia" }, "a-owner");
    if (!res.ok) throw new Error("create failed");
    const token = tokenOf(res.url);
    const user = mockStore.users.find((u) => u.id === res.userId)!;
    user.agencyId = "B"; // the user no longer matches the invite's agency: activation updates nothing
    await expect(claimAgencyInvite(token)).resolves.toBeNull();
    expect(mockStore.invites.find((i) => i.userId === res.userId)!.usedAt).toBeNull();
    // The rollback restored copies of the rows: look the user up again.
    const after = mockStore.users.find((u) => u.id === res.userId)!;
    expect(after.isActive).toBe(false);
    after.agencyId = "A";
    await expect(claimAgencyInvite(token)).resolves.toEqual({ userId: res.userId, agencyId: "A" });
  });

  it("is null for garbage", async () => {
    await expect(claimAgencyInvite("nope")).resolves.toBeNull();
    await expect(claimAgencyInvite("")).resolves.toBeNull();
  });
});

describe("findOpenInvite", () => {
  it("returns the agency's brand name without using the invite", async () => {
    const res = await createAgencyInvite("A", { email: "new@a.test", name: "Nia" }, "a-owner");
    if (!res.ok) throw new Error("create failed");
    await expect(findOpenInvite(tokenOf(res.url))).resolves.toEqual({ agencyName: "Kogan Digital" });
    expect(mockStore.invites[0].usedAt).toBeNull();
    await expect(findOpenInvite("unknown")).resolves.toBeNull();
  });
});

describe("removeAgencyUser", () => {
  it("refuses the last active user", async () => {
    await expect(removeAgencyUser("A", "a-owner", "a-owner")).resolves.toEqual({
      ok: false,
      error: "You can't remove the last person on this team.",
    });
    expect(mockStore.users.find((u) => u.id === "a-owner")!.isActive).toBe(true);
  });

  it("removes another user and cancels their open invites; agency B can't remove A's user", async () => {
    mockStore.users.push({ id: "a-2", email: "two@a.test", role: "AGENCY", isActive: true, agencyId: "A", agencyRole: "STAFF" });
    await expect(removeAgencyUser("B", "a-2", "b-owner")).resolves.toMatchObject({ ok: false });
    expect(mockStore.users.find((u) => u.id === "a-2")!.isActive).toBe(true);
    await expect(removeAgencyUser("A", "a-2", "a-owner")).resolves.toEqual({ ok: true });
    expect(mockStore.users.find((u) => u.id === "a-2")!.isActive).toBe(false);
  });

  it("removed user: agencyAuth returns null", async () => {
    mockStore.users.push({ id: "a-2", email: "two@a.test", role: "AGENCY", isActive: true, agencyId: "A", agencyRole: "STAFF" });
    mockBaseAuth.mockResolvedValue({ user: { id: "a-2", role: "AGENCY" }, expires: "2099-01-01" });
    await expect(agencyAuth()).resolves.toMatchObject({ userId: "a-2", agencyId: "A" });
    await removeAgencyUser("A", "a-2", "a-owner");
    await expect(agencyAuth()).resolves.toBeNull();
  });

  it("cancels a pending invite for an invited user", async () => {
    const res = await createAgencyInvite("A", { email: "new@a.test", name: "Nia" }, "a-owner");
    if (!res.ok) throw new Error("create failed");
    await expect(removeAgencyUser("A", res.userId, "a-owner")).resolves.toEqual({ ok: true });
    await expect(claimAgencyInvite(tokenOf(res.url))).resolves.toBeNull();
  });
});

describe("listAgencyUsers", () => {
  it("lists only this agency's users with status and last sign-in", async () => {
    const invited = await createAgencyInvite("A", { email: "new@a.test", name: "Nia" }, "a-owner");
    if (!invited.ok) throw new Error("create failed");
    mockStore.users.push({ id: "a-old", email: "old@a.test", name: "Old", role: "AGENCY", isActive: false, agencyId: "A", agencyRole: "STAFF" });
    const older = new Date("2026-12-01T00:00:00Z");
    const newer = new Date("2026-12-05T00:00:00Z");
    mockStore.codes.push({ id: "c1", email: "owner@a.test", consumedAt: older }, { id: "c2", email: "owner@a.test", consumedAt: newer });
    mockStore.invites.push({ id: "i-old", agencyId: "A", userId: "a-owner", tokenHash: "x", usedAt: new Date("2026-11-01T00:00:00Z"), cancelledAt: null, expiresAt: new Date(0) });

    const rows = await listAgencyUsers("A");
    expect(rows.map((r) => r.id).sort()).toEqual(["a-old", "a-owner", invited.userId].sort());
    const byId = Object.fromEntries(rows.map((r) => [r.id, r]));
    expect(byId["a-owner"]).toMatchObject({ status: "ACTIVE", lastSignInAt: newer, email: "owner@a.test" });
    expect(byId[invited.userId]).toMatchObject({ status: "INVITED", lastSignInAt: null });
    expect(byId["a-old"]).toMatchObject({ status: "REMOVED", everJoined: false });
    expect(byId["a-owner"].everJoined).toBe(true);
    expect(byId[invited.userId].everJoined).toBe(false);
  });
});

describe("ownership helpers (the portal's cross-agency boundary)", () => {
  it("findAgencyUser: own users accepted; another agency's, team and CLIENT users refused", async () => {
    await expect(findAgencyUser("A", "a-owner")).resolves.toMatchObject({ id: "a-owner", email: "owner@a.test", isActive: true });
    await expect(findAgencyUser("B", "a-owner")).resolves.toBeNull();
    await expect(findAgencyUser("A", "team1")).resolves.toBeNull();
    await expect(findAgencyUser("A", "client1")).resolves.toBeNull();
    await expect(findAgencyUser("A", "nope")).resolves.toBeNull();
    await expect(findAgencyUser("A", "")).resolves.toBeNull();
  });

  it("agencyOwnsInvite: own invite accepted, another agency's refused", async () => {
    const res = await createAgencyInvite("A", { email: "new@a.test", name: "Nia" }, "a-owner");
    if (!res.ok) throw new Error("create failed");
    const id = mockStore.invites[0].id as string;
    await expect(agencyOwnsInvite("A", id)).resolves.toBe(true);
    await expect(agencyOwnsInvite("B", id)).resolves.toBe(false);
    await expect(agencyOwnsInvite("A", "nope")).resolves.toBe(false);
    await expect(agencyOwnsInvite("A", "")).resolves.toBe(false);
  });
});

describe("agency owner", () => {
  const role = (id: string) => mockStore.users.find((u) => u.id === id)!.agencyRole;

  it("the first person invited to an agency with no owner becomes the OWNER; the next is STAFF", async () => {
    const first = await createAgencyInvite("C", { email: "first@c.test", name: "Cy" }, "team1");
    const second = await createAgencyInvite("C", { email: "second@c.test", name: "Di" }, "team1");
    if (!first.ok || !second.ok) throw new Error("create failed");
    expect(role(first.userId)).toBe("OWNER");
    expect(role(second.userId)).toBe("STAFF");
  });

  it("an owner whose invite expired doesn't count: the next invite becomes the owner", async () => {
    const first = await createAgencyInvite("C", { email: "first@c.test", name: "Cy" }, "team1", Date.now() - 8 * 86_400_000);
    if (!first.ok) throw new Error("create failed");
    const next = await createAgencyInvite("C", { email: "next@c.test", name: "Ed" }, "team1");
    if (!next.ok) throw new Error("create failed");
    expect(role(next.userId)).toBe("OWNER");
  });

  it("removing the owner clears the role, so Health asks for a new one", async () => {
    mockStore.users.push({ id: "a-2", email: "two@a.test", role: "AGENCY", isActive: true, agencyId: "A", agencyRole: "STAFF" });
    await expect(removeAgencyUser("A", "a-owner", "a-2")).resolves.toEqual({ ok: true });
    expect(role("a-owner")).toBe("STAFF");
  });

  it("setAgencyOwner moves ownership to an active or invited person; everyone else becomes STAFF", async () => {
    mockStore.users.push({ id: "a-2", email: "two@a.test", role: "AGENCY", isActive: true, agencyId: "A", agencyRole: "STAFF" });
    await expect(setAgencyOwner("A", "a-2")).resolves.toEqual({ ok: true });
    expect(role("a-2")).toBe("OWNER");
    expect(role("a-owner")).toBe("STAFF");
    const invited = await createAgencyInvite("A", { email: "new@a.test", name: "Nia" }, "a-2");
    if (!invited.ok) throw new Error("create failed");
    await expect(setAgencyOwner("A", invited.userId)).resolves.toEqual({ ok: true });
    expect(role(invited.userId)).toBe("OWNER");
    expect(role("a-2")).toBe("STAFF");
    expect(role("b-owner")).toBe("OWNER");
  });

  it("setAgencyOwner refuses a removed person and another agency's person", async () => {
    mockStore.users.push({ id: "a-gone", email: "gone@a.test", role: "AGENCY", isActive: false, agencyId: "A", agencyRole: "STAFF" });
    await expect(setAgencyOwner("A", "a-gone")).resolves.toEqual({ ok: false, error: "Invite them again first." });
    await expect(setAgencyOwner("A", "b-owner")).resolves.toEqual({ ok: false, error: "Person not found." });
    expect(role("a-owner")).toBe("OWNER");
    expect(role("b-owner")).toBe("OWNER");
  });

  it("listAgencyUsers marks the owner", async () => {
    const rows = await listAgencyUsers("A");
    expect(rows.find((r) => r.id === "a-owner")?.owner).toBe(true);
  });
});
