// Report day handling in createAndLinkClients, without a database (mocked prisma).
const create = jest.fn(async () => ({ id: "new1" }));
const tx = {
  clientAccount: { findFirst: jest.fn(async () => null), create },
  agencyGoogleLogin: { findFirst: jest.fn() },
  clientDataSourceId: { findFirst: jest.fn() },
  clientDataSource: { updateMany: jest.fn() },
};
jest.mock("@/lib/prisma", () => ({ __esModule: true, default: { $transaction: jest.fn(async (cb: (t: typeof tx) => unknown) => cb(tx)) } }));
jest.mock("@/lib/platform/data-source-ids", () => ({ DataSourceIdTakenError: class extends Error {}, addClientDataSourceId: jest.fn(), normalizeExternalId: (_s: string, id: string) => id }));
jest.mock("@/lib/clients/post-create", () => ({ afterClientCreated: jest.fn() }));

import { createAndLinkClients } from "../create-and-link";

const sel = (reportDay: number | null) => [{ clientAccountId: null, newClient: { businessName: "Acme", website: "acme.com", reportDay }, picks: [] }];

beforeEach(() => create.mockClear());

it("stores a reporting day of 31", async () => {
  const r = await createAndLinkClients("agA", "u1", sel(31));
  expect((create.mock.calls as unknown[][])[0][0]).toMatchObject({ data: { reportDay: 31 } });
  expect(r).toMatchObject({ created: 1, skipped: [] });
});

it("skips a reporting day of 40 with the reason, creating nothing", async () => {
  const r = await createAndLinkClients("agA", "u1", sel(40));
  expect(create).not.toHaveBeenCalled();
  expect(r.created).toBe(0);
  expect(r.skipped).toEqual([{ businessName: "Acme", reason: "Reporting day must be a day of the month (1-31)" }]);
});

it("keeps a missing reporting day as null", async () => {
  await createAndLinkClients("agA", "u1", sel(null));
  expect((create.mock.calls as unknown[][])[0][0]).toMatchObject({ data: { reportDay: null } });
});
