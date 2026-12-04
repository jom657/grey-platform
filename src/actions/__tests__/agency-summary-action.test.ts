/**
 * @jest-environment node
 */
// getAgencySummary: ADMIN / MANAGER only; every agency listed, two of them here.
let role = "ADMIN";
jest.mock("@/lib/auth", () => ({ auth: jest.fn(async () => ({ user: { id: "u1" } })), portalAuth: jest.fn(async () => null) }));
jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: {
    user: { findUnique: jest.fn(async () => ({ role })) },
    agency: {
      findMany: jest.fn(async () => [
        { id: "a_magnet", name: "Magnet Marketing" },
        { id: "a_seo", name: "Agency SEO" },
      ]),
    },
    project: { findMany: jest.fn(async () => []) },
  },
}));
jest.mock("@/lib/analytics-store/read", () => ({
  loadStoreClients: jest.fn(async () => []),
  readHealthInputs: jest.fn(async () => []),
  withStore: jest.fn(),
}));

import { getAgencySummary } from "../analytics";

const ENV = { ...process.env };
afterAll(() => {
  process.env = ENV;
});

it.each(["MEMBER", "CLIENT"])("%s is refused", async (r) => {
  role = r;
  await expect(getAgencySummary()).rejects.toThrow(/Forbidden/);
});

it("an ADMIN gets every agency, unscored while analytics isn't connected", async () => {
  role = "ADMIN";
  delete process.env.ANALYTICS_READER_URL;
  const s = await getAgencySummary();
  expect(s.configured).toBe(false);
  expect(s.rows.map((r) => [r.agencyId, r.score])).toEqual([
    ["a_seo", null],
    ["a_magnet", null],
  ]);
});
