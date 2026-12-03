import { createHash } from "crypto";

// In-memory AgencyIntakeLink table.
const rows = new Map<string, { agencyId: string; tokenHash: string }>();
const prismaMock = {
  agencyIntakeLink: {
    upsert: jest.fn(async ({ where, create, update }) => {
      const row = { agencyId: where.agencyId, tokenHash: (rows.has(where.agencyId) ? update : create).tokenHash };
      rows.set(where.agencyId, row);
      return row;
    }),
    findUnique: jest.fn(async ({ where }) => {
      const row = [...rows.values()].find((r) => r.tokenHash === where.tokenHash);
      return row
        ? { agency: { id: row.agencyId, brandName: "Acme SEO", logoUrl: null, intakeOfferings: ["SEO:local"], kind: "WHITE_LABEL" } }
        : null;
    }),
  },
};
jest.mock("@/lib/prisma", () => ({ __esModule: true, default: prismaMock, prisma: prismaMock }));

import { findAgencyByIntakeToken, rotateIntakeLink } from "@/lib/intake/links";

const sha = (t: string) => createHash("sha256").update(t).digest("hex");

beforeEach(() => {
  rows.clear();
  process.env.PLATFORM_URL = "https://app.platform.test";
});

it("returns a URL with the token and stores only its hash", async () => {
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

it("unknown or malformed tokens find nothing", async () => {
  await expect(findAgencyByIntakeToken("nope")).resolves.toBeNull();
  await expect(findAgencyByIntakeToken("")).resolves.toBeNull();
});
