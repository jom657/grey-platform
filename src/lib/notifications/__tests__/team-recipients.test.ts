/**
 * @jest-environment node
 */
import { isAgencyUser, withoutAgencyUsers } from "../team-recipients";

const findMany = jest.fn();
const findUnique = jest.fn();
jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: {
    user: {
      findMany: (...a: unknown[]) => findMany(...a),
      findUnique: (...a: unknown[]) => findUnique(...a),
    },
  },
}));

describe("team recipients", () => {
  beforeEach(() => {
    findMany.mockReset();
    findUnique.mockReset();
  });

  it("drops agency users and keeps order, in one query", async () => {
    findMany.mockResolvedValue([{ id: "agency" }]);
    expect(await withoutAgencyUsers(["team", "agency", "team2"])).toEqual(["team", "team2"]);
    expect(findMany).toHaveBeenCalledTimes(1);
    expect(findMany.mock.calls[0][0].where).toEqual({ id: { in: ["team", "agency", "team2"] }, role: "AGENCY" });
  });

  it("does not query for an empty list", async () => {
    expect(await withoutAgencyUsers([])).toEqual([]);
    expect(findMany).not.toHaveBeenCalled();
  });

  it("isAgencyUser reads the role", async () => {
    findUnique.mockResolvedValueOnce({ role: "AGENCY" }).mockResolvedValueOnce({ role: "ADMIN" }).mockResolvedValueOnce(null);
    expect(await isAgencyUser("a")).toBe(true);
    expect(await isAgencyUser("b")).toBe(false);
    expect(await isAgencyUser("c")).toBe(false);
  });
});
