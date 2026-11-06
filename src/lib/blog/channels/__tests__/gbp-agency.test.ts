/**
 * @jest-environment node
 */
jest.mock("@/lib/gbp/oauth", () => ({ isGbpConfigured: () => true }));
jest.mock("@/lib/gbp/api", () => ({ createLocalPost: jest.fn() }));
jest.mock("@/lib/gbp/linkage", () => ({ getClientGbpLocationNames: jest.fn() }));
jest.mock("@/lib/agencies/agency", () => ({ getAgencyForClient: jest.fn() }));

import { createLocalPost } from "@/lib/gbp/api";
import { getClientGbpLocationNames } from "@/lib/gbp/linkage";
import { getAgencyForClient } from "@/lib/agencies/agency";
import { gbpConnector } from "../gbp";

const input = { clientAccountId: "c1", text: "t", link: null, imageUrl: null } as Parameters<
  typeof gbpConnector.publish
>[0];

it("the blog GBP connector fails with a message for a white-label client and calls no Google API", async () => {
  (getAgencyForClient as jest.Mock).mockResolvedValue({ kind: "WHITE_LABEL", name: "Kogan LLC" });
  await expect(gbpConnector.publish(input)).rejects.toThrow("Kogan LLC");
  expect(createLocalPost).not.toHaveBeenCalled();
  expect(getClientGbpLocationNames).not.toHaveBeenCalled();
});
