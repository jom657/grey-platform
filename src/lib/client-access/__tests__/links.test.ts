// Access links with a mocked prisma (pattern of src/lib/reports/__tests__/links.test.ts).
import { createHash } from "node:crypto";

type Row = {
  id: string; clientAccountId: string; agencyId: string; tokenHash: string; tokenEnc: string;
  createdById: string; createdAt: Date; revokedAt: Date | null; lastOpenedAt: Date | null;
};
const rows: Row[] = [];
const clients: Record<string, { agencyId: string; status: string }> = {};

jest.mock("@/lib/agents/security/crypto", () => ({
  encryptKey: (s: string) => `enc:${Buffer.from(s).toString("hex")}`,
  decryptKey: (s: string) => {
    if (!s.startsWith("enc:")) throw new Error("Unsupported state or unable to authenticate data");
    return Buffer.from(s.replace(/^enc:/, ""), "hex").toString();
  },
}));

jest.mock("@/lib/prisma", () => {
  const link = {
    create: jest.fn(async ({ data }: { data: Omit<Row, "id" | "createdAt" | "revokedAt" | "lastOpenedAt"> }) => {
      const row = { id: `l${rows.length + 1}`, createdAt: new Date(), revokedAt: null, lastOpenedAt: null, ...data };
      rows.push(row);
      return { id: row.id };
    }),
    findUnique: jest.fn(async ({ where }: { where: { tokenHash: string } }) => {
      const r = rows.find((x) => x.tokenHash === where.tokenHash);
      if (!r) return null;
      return { ...r, clientAccount: clients[r.clientAccountId] ?? null };
    }),
    findFirst: jest.fn(async ({ where }: { where: { agencyId: string; clientAccountId: string; revokedAt: null } }) =>
      rows.filter((r) => r.agencyId === where.agencyId && r.clientAccountId === where.clientAccountId && !r.revokedAt)
        .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())[0] ?? null),
    updateMany: jest.fn(async ({ where, data }: { where: { id?: string; agencyId?: string; clientAccountId?: string; revokedAt?: null }; data: Partial<Row> }) => {
      let count = 0;
      for (const r of rows) {
        if (where.id && r.id !== where.id) continue;
        if (where.agencyId && r.agencyId !== where.agencyId) continue;
        if (where.clientAccountId && r.clientAccountId !== where.clientAccountId) continue;
        if (where.revokedAt === null && r.revokedAt) continue;
        Object.assign(r, data);
        count++;
      }
      return { count };
    }),
    update: jest.fn(async ({ where, data }: { where: { id: string }; data: Partial<Row> }) => {
      const r = rows.find((x) => x.id === where.id)!;
      Object.assign(r, data);
      return r;
    }),
  };
  const client = { clientAccessLink: link, $transaction: async (fn: (tx: unknown) => unknown) => fn({ clientAccessLink: link }) };
  return { __esModule: true, default: client };
});

import { issueAccessLink, resolveAccessLink, currentAccessLink, revokeAccessLinks, hashAccessToken } from "../links";

const tokenOf = (url: string) => url.split("/access/")[1];

beforeEach(() => {
  rows.length = 0;
  for (const k of Object.keys(clients)) delete clients[k];
  clients.c1 = { agencyId: "a1", status: "ACTIVE" };
  process.env.NEXT_PUBLIC_APP_URL = "https://app.example.com/";
});

describe("client access links", () => {
  it("issued token resolves to its client and agency", async () => {
    const { id, url } = await issueAccessLink("c1", "a1", "u1");
    expect(url.startsWith("https://app.example.com/access/")).toBe(true);
    expect(await resolveAccessLink(tokenOf(url))).toEqual({ clientAccountId: "c1", agencyId: "a1", linkId: id });
  });

  it("issuing a new link revokes the old one", async () => {
    const first = await issueAccessLink("c1", "a1", "u1");
    const second = await issueAccessLink("c1", "a1", "u1");
    expect(await resolveAccessLink(tokenOf(first.url))).toBeNull();
    expect(await resolveAccessLink(tokenOf(second.url))).not.toBeNull();
  });

  it("only the hash and ciphertext are stored", async () => {
    const { url } = await issueAccessLink("c1", "a1", "u1");
    const token = tokenOf(url);
    expect(rows[0].tokenHash).toBe(createHash("sha256").update(token).digest("hex"));
    expect(hashAccessToken(token)).toBe(rows[0].tokenHash);
    expect(rows[0].tokenEnc).not.toBe(token);
    expect(JSON.stringify(rows)).not.toContain(token);
    expect(token.length).toBeGreaterThanOrEqual(43);
  });

  it("archived client or another agency's client resolves to null", async () => {
    const { url } = await issueAccessLink("c1", "a1", "u1");
    clients.c1.status = "ARCHIVED";
    expect(await resolveAccessLink(tokenOf(url))).toBeNull();
    clients.c1 = { agencyId: "a1", status: "ACTIVE" };
    expect(await resolveAccessLink(tokenOf(url))).not.toBeNull();
    clients.c1.agencyId = "a2";
    expect(await resolveAccessLink(tokenOf(url))).toBeNull();
  });

  it("resolving sets lastOpenedAt", async () => {
    const { url } = await issueAccessLink("c1", "a1", "u1");
    expect(rows[0].lastOpenedAt).toBeNull();
    await resolveAccessLink(tokenOf(url));
    expect(rows[0].lastOpenedAt).toBeInstanceOf(Date);
  });

  it("currentAccessLink returns the same url and is scoped by agency", async () => {
    const { url } = await issueAccessLink("c1", "a1", "u1");
    const cur = await currentAccessLink("a1", "c1");
    expect(cur?.url).toBe(url);
    expect(cur?.lastOpenedAt).toBeNull();
    expect(await currentAccessLink("a2", "c1")).toBeNull();
  });

  it("revokeAccessLinks closes the open link", async () => {
    const { url } = await issueAccessLink("c1", "a1", "u1");
    await revokeAccessLinks("a2", "c1");
    expect(await currentAccessLink("a1", "c1")).not.toBeNull();
    await revokeAccessLinks("a1", "c1");
    expect(await currentAccessLink("a1", "c1")).toBeNull();
    expect(await resolveAccessLink(tokenOf(url))).toBeNull();
  });

  it("an undecryptable link gives null (logged by id, never the ciphertext) so a new one can be issued", async () => {
    rows.push({
      id: "lbad", clientAccountId: "c1", agencyId: "a1", tokenHash: "h", tokenEnc: "garbage-ciphertext",
      createdById: "u1", createdAt: new Date(), revokedAt: null, lastOpenedAt: null,
    });
    const err = jest.spyOn(console, "error").mockImplementation(() => {});
    expect(await currentAccessLink("a1", "c1")).toBeNull();
    expect(err).toHaveBeenCalled();
    const logged = JSON.stringify(err.mock.calls);
    expect(logged).toContain("lbad");
    expect(logged).not.toContain("garbage-ciphertext");
    err.mockRestore();
  });

  it("unknown and empty tokens resolve to null", async () => {
    await issueAccessLink("c1", "a1", "u1");
    expect(await resolveAccessLink("not-a-real-token")).toBeNull();
    expect(await resolveAccessLink("")).toBeNull();
  });
});
