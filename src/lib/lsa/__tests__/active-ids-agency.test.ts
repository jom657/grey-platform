/**
 * @jest-environment node
 */
jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: { lsaAutomationConfig: { findMany: jest.fn(async () => []) } },
}));
jest.mock("@/lib/magnet/db", () => ({
  isMagnetConfigured: () => true,
  magnetQuery: jest.fn(async () => [
    { lsa_customer_id: "111", inactive: false },
    { lsa_customer_id: "222", inactive: false },
  ]),
}));
jest.mock("@/lib/agencies/recipients", () => ({
  whiteLabelLsaCustomerIds: jest.fn(async () => new Set(["222"])),
}));

jest.mock("../clients", () => ({
  lsaDigits: (id: string) => id.replace(/\D/g, ""),
  readyWhiteLabelLsaIds: async () => new Set(),
  whiteLabelLsaRows: async () => [],
}));

import { listActiveLsaCustomerIds } from "../sync";

it("leaves white-label clients out of the LSA ticks", async () => {
  expect([...(await listActiveLsaCustomerIds())]).toEqual(["111"]);
});
