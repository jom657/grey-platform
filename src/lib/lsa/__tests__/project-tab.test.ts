/**
 * @jest-environment node
 */
// B3: the project page (a team page) shows its LSA tab when the project's client
// has LSA ids in ClientDataSourceId (the inbox's lookup) and its agency has
// tool:lsa, for every agency: white-label and Magnet alike. The magnet DB is
// never read.
jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: { agency: { findUnique: jest.fn() } },
}));
jest.mock("@/lib/platform/data-source-ids", () => ({ clientExternalIds: jest.fn() }));
jest.mock("@/lib/magnet/mapping", () => ({ resolveMagnetClient: jest.fn() }));
jest.mock("@/lib/magnet/db", () => ({ isMagnetConfigured: () => true, magnetQuery: jest.fn() }));

import prisma from "@/lib/prisma";
import { magnetQuery } from "@/lib/magnet/db";
import { resolveMagnetClient } from "@/lib/magnet/mapping";
import { clientExternalIds } from "@/lib/platform/data-source-ids";
import { projectShowsLsaTab } from "../project-tab";

const agency = prisma.agency.findUnique as jest.Mock;
const ids = clientExternalIds as jest.Mock;

beforeEach(() => {
  jest.clearAllMocks();
  agency.mockResolvedValue({ kind: "HOUSE", features: ["tool:lsa"] });
  ids.mockResolvedValue(["1110000001"]);
});

it("shows for a Magnet client with an LSA id, from ClientDataSourceId (no magnet DB)", async () => {
  expect(await projectShowsLsaTab({ clientAccountId: "c_magnet", agencyId: "agency_magnet" })).toBe(true);
  expect(ids).toHaveBeenCalledWith("c_magnet", "GOOGLE_ADS");
  expect(resolveMagnetClient).not.toHaveBeenCalled();
  expect(magnetQuery).not.toHaveBeenCalled();
});

it("hidden when the client has no active LSA id", async () => {
  ids.mockResolvedValue([]);
  expect(await projectShowsLsaTab({ clientAccountId: "c_magnet", agencyId: "agency_magnet" })).toBe(false);
});

it("hidden for a project with no client", async () => {
  expect(await projectShowsLsaTab({ clientAccountId: null, agencyId: "agency_magnet" })).toBe(false);
  expect(ids).not.toHaveBeenCalled();
});

it("shows for a white-label client with an LSA id and tool:lsa", async () => {
  agency.mockResolvedValue({ kind: "WHITE_LABEL", features: ["tool:lsa"] });
  expect(await projectShowsLsaTab({ clientAccountId: "c_b", agencyId: "agency_b" })).toBe(true);
  expect(ids).toHaveBeenCalledWith("c_b", "GOOGLE_ADS");
});

it("hidden for a white-label client whose agency doesn't have tool:lsa", async () => {
  agency.mockResolvedValue({ kind: "WHITE_LABEL", features: ["tool:gbp"] });
  expect(await projectShowsLsaTab({ clientAccountId: "c_b", agencyId: "agency_b" })).toBe(false);
  expect(ids).not.toHaveBeenCalled();
});

it("a white-label client with tool:lsa but no active LSA id: hidden", async () => {
  agency.mockResolvedValue({ kind: "WHITE_LABEL", features: ["tool:lsa"] });
  ids.mockResolvedValue([]);
  expect(await projectShowsLsaTab({ clientAccountId: "c_b", agencyId: "agency_b" })).toBe(false);
});

it("a failed lookup hides the tab and never breaks the page", async () => {
  ids.mockRejectedValue(new Error("db down"));
  const spy = jest.spyOn(console, "error").mockImplementation(() => {});
  expect(await projectShowsLsaTab({ clientAccountId: "c_magnet", agencyId: "agency_magnet" })).toBe(false);
  spy.mockRestore();
});
