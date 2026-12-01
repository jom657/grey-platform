/**
 * @jest-environment node
 */
jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: {
    clientAccount: { findMany: jest.fn() },
    client: { findMany: jest.fn(async () => []) },
    project: { findMany: jest.fn(async () => []) },
    user: { findMany: jest.fn(async () => []) },
  },
}));

import prisma from "@/lib/prisma";
import { findWhiteLabelRecipients, whiteLabelLsaCustomerIds } from "../recipients";

const findMany = prisma.clientAccount.findMany as jest.Mock;

beforeEach(() => jest.clearAllMocks());

describe("findWhiteLabelRecipients", () => {
  it("matches contact, CC, project and portal user addresses, ignoring case", async () => {
    findMany.mockResolvedValue([
      {
        contactEmail: "Owner@Client.com",
        ccEmails: ["cc@client.com"],
        project: { clientEmail: "billing@client.com", clientUsers: [{ email: "portal@client.com" }] },
      },
    ]);
    const hits = await findWhiteLabelRecipients([
      "owner@client.com",
      "CC@client.com",
      "billing@CLIENT.com",
      "portal@client.com",
      "team@magnet.com",
    ]);
    expect([...hits].sort()).toEqual([
      "billing@client.com",
      "cc@client.com",
      "owner@client.com",
      "portal@client.com",
    ]);
  });

  it("only looks at white-label clients", async () => {
    findMany.mockResolvedValue([]);
    await findWhiteLabelRecipients(["a@b.com"]);
    expect(findMany.mock.calls[0][0].where).toEqual({ agency: { kind: "WHITE_LABEL" } });
  });

  it("blocks a white-label project's own addresses even with no client account", async () => {
    findMany.mockResolvedValue([]);
    const projectFind = prisma.project.findMany as jest.Mock;
    // Only projects whose own agency is white label are returned; a house one never is.
    projectFind.mockImplementation(async ({ where }: { where: { agency?: { kind?: string } } }) =>
      where.agency?.kind === "WHITE_LABEL"
        ? [{ clientEmail: "Boss@Unlinked-B.test", clientUsers: [{ email: "portal@unlinked-b.test" }] }]
        : [{ clientEmail: "house@project.test", clientUsers: [] }],
    );
    const hits = await findWhiteLabelRecipients(["boss@unlinked-b.test", "portal@unlinked-b.test", "house@project.test"]);
    expect([...hits].sort()).toEqual(["boss@unlinked-b.test", "portal@unlinked-b.test"]);
    expect(projectFind.mock.calls[0][0].where).toEqual({ agency: { kind: "WHITE_LABEL" } });
  });

  it("does no lookup for an empty list", async () => {
    expect((await findWhiteLabelRecipients([])).size).toBe(0);
    expect(findMany).not.toHaveBeenCalled();
  });
});

describe("whiteLabelLsaCustomerIds", () => {
  it("splits comma-separated ids", async () => {
    findMany.mockResolvedValue([{ lsaCustomerId: "111, 222" }, { lsaCustomerId: null }]);
    expect([...(await whiteLabelLsaCustomerIds())].sort()).toEqual(["111", "222"]);
  });
});
