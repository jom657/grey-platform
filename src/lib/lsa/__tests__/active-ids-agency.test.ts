/**
 * @jest-environment node
 */
// B3 follow-up: the LSA ticks run for every agency's ready ids (Magnet included),
// from ClientDataSourceId. The magnet DB is never read, even when configured.
jest.mock("@/lib/magnet/db", () => ({
  isMagnetConfigured: () => true,
  magnetQuery: jest.fn(async () => [{ lsa_customer_id: "111", inactive: false }]),
}));
jest.mock("../clients", () => ({
  lsaDigits: (id: string) => id.replace(/\D/g, ""),
  readyLsaCustomerIds: jest.fn(async () => new Set(["1110000001", "2220000002"])),
  lsaClientRows: jest.fn(async () => [
    { lsaCustomerId: "1110000001", agencyId: "agency_magnet", hasFeature: true },
    { lsaCustomerId: "2220000002", agencyId: "agency_b", hasFeature: true },
    { lsaCustomerId: "3330000003", agencyId: "agency_off", hasFeature: false },
  ]),
}));

import { magnetQuery } from "@/lib/magnet/db";
import { listActiveLsaCustomerIds, listLinkedLsaCustomerIds } from "../sync";

it("the LSA ticks run on every agency's ready ids, Magnet's included", async () => {
  expect([...(await listActiveLsaCustomerIds())].sort()).toEqual(["1110000001", "2220000002"]);
  expect(magnetQuery).not.toHaveBeenCalled();
});

it("linked ids are every client's whose agency has tool:lsa", async () => {
  expect([...(await listLinkedLsaCustomerIds())].sort()).toEqual(["1110000001", "2220000002"]);
  expect(magnetQuery).not.toHaveBeenCalled();
});
