jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: {
    metaConnection: { upsert: jest.fn(), findUnique: jest.fn(), update: jest.fn(), delete: jest.fn() },
  },
}));

import prisma from "@/lib/prisma";
import { encryptKey } from "@/lib/agents/security/crypto";
import { deleteMetaConnection, pendingPages, saveMetaPage } from "@/lib/meta/connection";

const db = prisma as unknown as { metaConnection: Record<string, jest.Mock> };
const fetchMock = jest.fn();
global.fetch = fetchMock as unknown as typeof fetch;

beforeEach(() => {
  jest.clearAllMocks();
  process.env.AGENT_ENCRYPTION_KEY = "b".repeat(64);
  process.env.PLATFORM_META_APP_SECRET = "sec";
});

const page = { id: "p1", name: "Acme", picture: "u", accessToken: "pt", igUserId: "ig1", igUsername: "acme" };

test("saveMetaPage stores the encrypted page token and clears the user token", async () => {
  db.metaConnection.upsert.mockResolvedValue({});
  await saveMetaPage("c1", "u1", page);
  const { update, create, where } = db.metaConnection.upsert.mock.calls[0][0];
  expect(where).toEqual({ clientAccountId: "c1" });
  expect(update).toMatchObject({ pageId: "p1", pageName: "Acme", igUserId: "ig1", userTokenEnc: null, lastError: null, connectedById: "u1" });
  expect(update.pageTokenEnc).toBeTruthy();
  expect(update.pageTokenEnc).not.toBe("pt");
  expect(create.clientAccountId).toBe("c1");
});

test("pendingPages returns [] without a pending token", async () => {
  db.metaConnection.findUnique.mockResolvedValue({ id: "m1", userTokenEnc: null });
  await expect(pendingPages("c1")).resolves.toEqual([]);
  expect(fetchMock).not.toHaveBeenCalled();
});

test("deleteMetaConnection deletes the row and never revokes the user's app authorization", async () => {
  // One team member's Facebook login usually connects many clients: a user-level
  // revoke would break all of them.
  db.metaConnection.findUnique.mockResolvedValue({ id: "m1", pageTokenEnc: encryptKey("pt"), userTokenEnc: encryptKey("ut") });
  await deleteMetaConnection("c1");
  expect(fetchMock).not.toHaveBeenCalled();
  expect(db.metaConnection.delete).toHaveBeenCalledWith({ where: { clientAccountId: "c1" } });
});
