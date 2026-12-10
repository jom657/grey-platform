/**
 * @jest-environment node
 */
jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: { clientAccount: { findMany: jest.fn() } },
}));
jest.mock("@/lib/platform/client-login", () => ({ checkClientLogins: jest.fn(async () => new Map()) }));
jest.mock("@/lib/platform/data-source-ids", () => ({
  externalIdRow: jest.fn(),
  externalIdsByClient: jest.fn(),
}));

import prisma from "@/lib/prisma";
import { externalIdRow } from "@/lib/platform/data-source-ids";
import { ownedLsaCustomer } from "../clients";

const A = "agency-a";
const B = "agency-b";
const db = prisma as unknown as { clientAccount: { findMany: jest.Mock } };

function setup(opts: { status?: string; features?: string[] } = {}) {
  (externalIdRow as jest.Mock).mockImplementation(async (_s: string, raw: string) =>
    raw.replace(/\D/g, "") === "1234567890"
      ? { clientAccountId: "cA", agencyId: A, externalId: "1234567890", linkStatus: null }
      : null,
  );
  db.clientAccount.findMany.mockResolvedValue([
    {
      id: "cA",
      businessName: "Acme",
      status: opts.status ?? "ACTIVE",
      agency: { kind: "AGENCY", features: opts.features ?? ["tool:lsa"] },
      project: null,
    },
  ]);
}

describe("ownedLsaCustomer", () => {
  it("owns only ids linked to the agency's active clients", async () => {
    setup();
    expect(await ownedLsaCustomer(A, "123-456-7890")).toEqual({ clientAccountId: "cA", businessName: "Acme" });
    expect(await ownedLsaCustomer(A, "1234567890")).not.toBeNull();
    expect(await ownedLsaCustomer(B, "123-456-7890")).toBeNull();
    expect(await ownedLsaCustomer(A, "999")).toBeNull();
  });
  it("refuses a cancelled client", async () => {
    setup({ status: "CANCELLED" });
    expect(await ownedLsaCustomer(A, "1234567890")).toBeNull();
  });
  it("refuses an agency without tool:lsa", async () => {
    setup({ features: [] });
    expect(await ownedLsaCustomer(A, "1234567890")).toBeNull();
  });
});
