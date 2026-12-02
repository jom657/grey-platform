/**
 * @jest-environment node
 *
 * Task E2: the white-label drop is gone. What is left: one agency's client
 * never gets another agency's mail, and no client gets team mail.
 */
jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: {
    clientAccount: { findMany: jest.fn(async () => []) },
    client: { findMany: jest.fn(async () => []) },
    project: { findMany: jest.fn(async () => []) },
    user: { findMany: jest.fn(async () => []) },
  },
}));

import prisma from "@/lib/prisma";
import { findBlockedRecipients } from "../recipients";

const db = prisma as unknown as Record<string, Record<string, jest.Mock>>;
const MAGNET = "agency_magnet";
const BRAVO = "E2_agency_bravo";

beforeEach(() => {
  jest.clearAllMocks();
  db.clientAccount.findMany.mockResolvedValue([]);
  db.client.findMany.mockResolvedValue([]);
  db.project.findMany.mockResolvedValue([]);
  db.user.findMany.mockResolvedValue([]);
});

describe("findBlockedRecipients", () => {
  it("lets an agency's own client through on that agency's mail (white-label included)", async () => {
    db.clientAccount.findMany.mockResolvedValue([{ agencyId: BRAVO, contactEmail: "Owner@Bravo-Client.test", ccEmails: [] }]);
    expect((await findBlockedRecipients(["owner@bravo-client.test"], BRAVO)).size).toBe(0);
  });

  it("drops agency B's client from agency A's mail, and A's from B's", async () => {
    db.clientAccount.findMany.mockResolvedValue([
      { agencyId: BRAVO, contactEmail: "owner@bravo-client.test", ccEmails: ["cc@bravo-client.test"] },
      { agencyId: MAGNET, contactEmail: "owner@magnet-client.test", ccEmails: [] },
    ]);
    const fromMagnet = await findBlockedRecipients(["OWNER@bravo-client.test", "cc@bravo-client.test", "owner@magnet-client.test"], MAGNET);
    expect([...fromMagnet].sort()).toEqual(["cc@bravo-client.test", "owner@bravo-client.test"]);
    const fromBravo = await findBlockedRecipients(["owner@magnet-client.test"], BRAVO);
    expect([...fromBravo]).toEqual(["owner@magnet-client.test"]);
  });

  it("checks project addresses and portal users by the project's own agency", async () => {
    db.project.findMany.mockResolvedValue([
      { agencyId: BRAVO, clientEmail: "Boss@Unlinked-B.test", clientUsers: [{ email: "portal@unlinked-b.test" }] },
    ]);
    const hits = await findBlockedRecipients(["boss@unlinked-b.test", "portal@unlinked-b.test"], MAGNET);
    expect([...hits].sort()).toEqual(["boss@unlinked-b.test", "portal@unlinked-b.test"]);
    expect((await findBlockedRecipients(["portal@unlinked-b.test"], BRAVO)).size).toBe(0);
  });

  it("checks AI Agents client addresses through the client account and the project link", async () => {
    db.client.findMany.mockResolvedValue([
      { contactEmail: "agent@b.test", ccEmails: ["agentcc@b.test"], clientAccount: null, projectLink: { project: { agencyId: BRAVO } } },
    ]);
    expect([...(await findBlockedRecipients(["agent@b.test", "agentcc@b.test"], MAGNET))].sort()).toEqual([
      "agent@b.test",
      "agentcc@b.test",
    ]);
  });

  it("an address on clients of both agencies goes through for either", async () => {
    db.clientAccount.findMany.mockResolvedValue([
      { agencyId: BRAVO, contactEmail: "shared@x.test", ccEmails: [] },
      { agencyId: MAGNET, contactEmail: "shared@x.test", ccEmails: [] },
    ]);
    expect((await findBlockedRecipients(["shared@x.test"], MAGNET)).size).toBe(0);
    expect((await findBlockedRecipients(["shared@x.test"], BRAVO)).size).toBe(0);
  });

  it("drops every client address from team mail (null agency)", async () => {
    db.clientAccount.findMany.mockResolvedValue([
      { agencyId: MAGNET, contactEmail: "owner@magnet-client.test", ccEmails: [] },
      { agencyId: BRAVO, contactEmail: "owner@bravo-client.test", ccEmails: [] },
    ]);
    const hits = await findBlockedRecipients(["owner@magnet-client.test", "owner@bravo-client.test", "someone@else.test"], null);
    expect([...hits].sort()).toEqual(["owner@bravo-client.test", "owner@magnet-client.test"]);
  });

  it("never drops an active team member on a client record", async () => {
    db.clientAccount.findMany.mockResolvedValue([{ agencyId: BRAVO, contactEmail: "Team@platform.test", ccEmails: [] }]);
    db.user.findMany.mockResolvedValue([{ email: "team@platform.test" }]);
    expect((await findBlockedRecipients(["team@platform.test"], MAGNET)).size).toBe(0);
    expect(db.user.findMany.mock.calls[0][0].where).toMatchObject({ role: { in: ["ADMIN", "MANAGER", "MEMBER"] }, isActive: true });
  });

  it("looks up only the addresses asked about", async () => {
    await findBlockedRecipients(["A@b.test"], MAGNET);
    expect(db.clientAccount.findMany.mock.calls[0][0].where).toEqual({
      OR: [{ contactEmail: { equals: "a@b.test", mode: "insensitive" } }, { ccEmails: { hasSome: ["a@b.test", "A@b.test"] } }],
    });
  });

  it("does no lookup for an empty list", async () => {
    expect((await findBlockedRecipients([], MAGNET)).size).toBe(0);
    expect(db.clientAccount.findMany).not.toHaveBeenCalled();
  });
});
