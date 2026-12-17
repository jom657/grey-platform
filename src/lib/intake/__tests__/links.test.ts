import { createHash } from "crypto";

// In-memory AgencyIntakeLink table.
const rows = new Map<string, { agencyId: string; tokenHash: string; tokenEnc: string | null }>();
const prismaMock = {
  agencyIntakeLink: {
    upsert: jest.fn(async ({ where, create, update }) => {
      const { tokenHash, tokenEnc } = rows.has(where.agencyId) ? update : create;
      const row = { agencyId: where.agencyId, tokenHash, tokenEnc };
      rows.set(where.agencyId, row);
      return row;
    }),
    findUnique: jest.fn(async ({ where }) => {
      if (where.agencyId) {
        const own = rows.get(where.agencyId);
        return own ? { tokenEnc: own.tokenEnc, createdAt: new Date(0), rotatedAt: null } : null;
      }
      const row = [...rows.values()].find((r) => r.tokenHash === where.tokenHash);
      return row
        ? { agency: { id: row.agencyId, brandName: "Acme SEO", logoUrl: null, intakeOfferings: ["SEO:local"], kind: "WHITE_LABEL" } }
        : null;
    }),
  },
};
jest.mock("@/lib/prisma", () => ({ __esModule: true, default: prismaMock, prisma: prismaMock }));

import { currentIntakeLink, findAgencyByIntakeToken, rotateIntakeLink } from "@/lib/intake/links";

const sha = (t: string) => createHash("sha256").update(t).digest("hex");

beforeEach(() => {
  rows.clear();
  process.env.PLATFORM_URL = "https://app.platform.test";
  process.env.AGENT_ENCRYPTION_KEY = "ab".repeat(32);
});

it("returns a URL with the token and stores its hash and an encrypted copy, never the token", async () => {
  const { url } = await rotateIntakeLink("ag1");
  const token = url.split("/start/")[1];
  expect(url.startsWith("https://app.platform.test/start/")).toBe(true);
  expect(token.length).toBeGreaterThanOrEqual(40);
  const stored = rows.get("ag1")!;
  expect(stored.tokenHash).toBe(sha(token));
  expect(JSON.stringify([...rows.values()])).not.toContain(token);
});

it("finds the agency by token", async () => {
  const { url } = await rotateIntakeLink("ag1");
  await expect(findAgencyByIntakeToken(url.split("/start/")[1])).resolves.toMatchObject({ id: "ag1", brandName: "Acme SEO" });
});

it("rotating again invalidates the old token", async () => {
  const first = (await rotateIntakeLink("ag1")).url.split("/start/")[1];
  const second = (await rotateIntakeLink("ag1")).url.split("/start/")[1];
  await expect(findAgencyByIntakeToken(first)).resolves.toBeNull();
  await expect(findAgencyByIntakeToken(second)).resolves.toMatchObject({ id: "ag1" });
});

it("shows an agency its own current link again, and no other agency's", async () => {
  const first = await rotateIntakeLink("ag1");
  const other = await rotateIntakeLink("ag2");
  expect((await currentIntakeLink("ag1"))?.url).toBe(first.url);
  expect((await currentIntakeLink("ag2"))?.url).toBe(other.url);
  const second = await rotateIntakeLink("ag1");
  expect((await currentIntakeLink("ag1"))?.url).toBe(second.url);
  await expect(currentIntakeLink("ag3")).resolves.toBeNull();
});

it("a link with no readable copy is still reported, without a URL", async () => {
  jest.spyOn(console, "error").mockImplementation(() => {});
  await rotateIntakeLink("ag1");
  const row = rows.get("ag1")!;
  row.tokenEnc = null;
  await expect(currentIntakeLink("ag1")).resolves.toMatchObject({ url: null });
  row.tokenEnc = "not-a-ciphertext";
  await expect(currentIntakeLink("ag1")).resolves.toMatchObject({ url: null });
});

it("unknown or malformed tokens find nothing", async () => {
  await expect(findAgencyByIntakeToken("nope")).resolves.toBeNull();
  await expect(findAgencyByIntakeToken("")).resolves.toBeNull();
});
