jest.mock("@/lib/gbp/oauth", () => ({ isGbpConfigured: jest.fn(() => true) }));
jest.mock("@/lib/gbp/api", () => ({ createLocalPost: jest.fn() }));
jest.mock("@/lib/gbp/linkage", () => ({ getClientGbpLocationNames: jest.fn() }));
jest.mock("@/lib/agencies/agency", () => ({
  getAgencyForClient: jest.fn(async () => ({ kind: "HOUSE", name: "Magnet Marketing" })),
}));

import { createLocalPost } from "@/lib/gbp/api";
import { getClientGbpLocationNames } from "@/lib/gbp/linkage";
import { getConnector } from "@/lib/blog/channels";
import { CONNECTED_CHANNELS, ALL_CHANNELS } from "@/lib/blog/constants";

it("GBP, Facebook and Instagram have connectors, matching CONNECTED_CHANNELS", () => {
  expect(getConnector("GBP")?.channel).toBe("GBP");
  expect(getConnector("FACEBOOK")?.channel).toBe("FACEBOOK");
  expect(getConnector("INSTAGRAM")?.channel).toBe("INSTAGRAM");
  expect(getConnector("LINKEDIN")).toBeNull();
  expect(ALL_CHANNELS.filter((c) => getConnector(c))).toEqual(CONNECTED_CHANNELS);
  expect(CONNECTED_CHANNELS).toEqual(["GBP", "FACEBOOK", "INSTAGRAM"]);
});

it("GBP posts with a Learn more button to the blog", async () => {
  (getClientGbpLocationNames as jest.Mock).mockResolvedValue(["accounts/1/locations/2"]);
  (createLocalPost as jest.Mock).mockResolvedValue("accounts/1/locations/2/localPosts/9");
  const out = await getConnector("GBP")!.publish({
    clientAccountId: "cla",
    text: "Hi",
    link: "https://acme.com/a/",
    imageUrl: "https://img",
  });
  expect(createLocalPost).toHaveBeenCalledWith("accounts/1/locations/2", {
    summary: "Hi",
    cta: { actionType: "LEARN_MORE", url: "https://acme.com/a/" },
    mediaSourceUrl: "https://img",
  });
  expect(out).toEqual({ externalId: "accounts/1/locations/2/localPosts/9" });
});

it("GBP isConnected needs a linked location", async () => {
  (getClientGbpLocationNames as jest.Mock).mockResolvedValue([]);
  expect(await getConnector("GBP")!.isConnected("cla")).toBe(false);
  await expect(getConnector("GBP")!.publish({ clientAccountId: "cla", text: "x", link: "l" })).rejects.toThrow(/No GBP location/);
});

it("GBP posts without a button when there is no blog link", async () => {
  (getClientGbpLocationNames as jest.Mock).mockResolvedValue(["loc"]);
  (createLocalPost as jest.Mock).mockResolvedValue("loc/localPosts/1");
  await getConnector("GBP")!.publish({ clientAccountId: "cla", text: "Hi", link: null });
  expect(createLocalPost).toHaveBeenCalledWith("loc", { summary: "Hi", cta: null, mediaSourceUrl: null });
});
