// "Team" means ADMIN / MANAGER / MEMBER. Agency staff (AGENCY) are not team:
// they can't be @-mentioned on internal work and aren't exempt from the
// white-label client email block.
const userFindMany = jest.fn(async () => []);
const prismaMock = {
  user: { findMany: userFindMany },
  clientAccount: {
    findMany: jest.fn(async () => [{ contactEmail: "owner@agencyclient.test", ccEmails: [], project: null }]),
  },
  client: { findMany: jest.fn(async () => []) },
  project: { findMany: jest.fn(async () => []) },
};
jest.mock("@/lib/prisma", () => ({ __esModule: true, default: prismaMock, prisma: prismaMock }));
jest.mock("@/lib/auth", () => ({ auth: jest.fn(async () => ({ user: { id: "u1", role: "ADMIN" } })) }));

beforeEach(() => jest.clearAllMocks());

const TEAM = { in: ["ADMIN", "MANAGER", "MEMBER"] };

it("mentionable users are team roles only", async () => {
  const { getMentionableUsers } = await import("@/actions/tasks");
  await getMentionableUsers();
  expect(userFindMany).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ role: TEAM }) }));
});

it("only team users are exempt from the white-label recipient block", async () => {
  const { findWhiteLabelRecipients } = await import("@/lib/agencies/recipients");
  await findWhiteLabelRecipients(["owner@agencyclient.test"]);
  expect(userFindMany).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ role: TEAM }) }));
});
