/**
 * @jest-environment node
 */
jest.mock("@/lib/gbp/oauth", () => ({ isGbpConfigured: async () => true, isGbpSetUp: () => true }));
jest.mock("@/lib/gbp/api", () => ({ createLocalPost: jest.fn(async () => "post-1") }));
jest.mock("@/lib/gbp/linkage", () => ({ getClientGbpLocationNames: jest.fn() }));
jest.mock("@/lib/agencies/agency", () => ({ getAgencyForClient: jest.fn() }));

import { createLocalPost } from "@/lib/gbp/api";
import { getClientGbpLocationNames } from "@/lib/gbp/linkage";
import { getAgencyForClient } from "@/lib/agencies/agency";
import { gbpConnector } from "../gbp";

const input = { clientAccountId: "c1", text: "t", link: null, imageUrl: null } as Parameters<
  typeof gbpConnector.publish
>[0];
const names = getClientGbpLocationNames as jest.Mock;

beforeEach(() => {
  jest.clearAllMocks();
  (getAgencyForClient as jest.Mock).mockResolvedValue({ kind: "WHITE_LABEL", name: "Kogan LLC" });
});

it("with no location, the message says the agency's login or feature isn't set up", async () => {
  names.mockResolvedValue([]);
  await expect(gbpConnector.publish(input)).rejects.toThrow("Kogan LLC");
  expect(createLocalPost).not.toHaveBeenCalled();
});

it("posts when the agency's login reaches the location", async () => {
  names.mockResolvedValue(["accounts/1/locations/9"]);
  expect(await gbpConnector.publish(input)).toEqual({ externalId: "post-1" });
});
