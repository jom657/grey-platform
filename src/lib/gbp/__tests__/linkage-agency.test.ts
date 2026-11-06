/**
 * @jest-environment node
 */
jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: { clientAccount: { findUnique: jest.fn(), findMany: jest.fn() } },
}));
jest.mock("../api", () => ({ listLocations: jest.fn() }));

import prisma from "@/lib/prisma";
import { listLocations } from "../api";
import { getClientGbpLocationNames, getClientGbpLocations, resolveGbpLinkage } from "../linkage";

const find = prisma.clientAccount.findUnique as jest.Mock;
const findMany = prisma.clientAccount.findMany as jest.Mock;
const locations = listLocations as jest.Mock;

beforeEach(() => {
  jest.clearAllMocks();
  locations.mockResolvedValue([{ name: "accounts/1/locations/9", title: "Example" }]);
});

it("gives a white-label client no locations and never calls Google", async () => {
  find.mockResolvedValue({ gbpLocationIds: "9", agency: { kind: "WHITE_LABEL" } });
  expect(await getClientGbpLocationNames("c1")).toEqual([]);
  expect(await getClientGbpLocations("c1")).toEqual([]);
  expect(locations).not.toHaveBeenCalled();
});

it("still resolves a house client's locations", async () => {
  find.mockResolvedValue({ gbpLocationIds: "9", agency: { kind: "HOUSE" } });
  expect(await getClientGbpLocationNames("c1")).toEqual(["accounts/1/locations/9"]);
});

it("the linkage graph only considers house clients", async () => {
  findMany.mockResolvedValue([]);
  await resolveGbpLinkage();
  expect(findMany.mock.calls[0][0].where).toMatchObject({ agency: { kind: "HOUSE" } });
});
