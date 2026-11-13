/**
 * @jest-environment node
 */
jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: {
    clientAccount: { findUnique: jest.fn(), create: jest.fn() },
  },
}));
jest.mock("@/lib/vault/queue", () => ({ enqueueVaultCollection: jest.fn() }));

import prisma from "@/lib/prisma";
import { HOUSE_AGENCY_ID } from "@/lib/agencies/constants";
import { clientAccountCreateSchema, clientAccountPatchSchema } from "@/lib/clients/schema";
import { newClientEmailError } from "@/lib/clients/new-client";
import { ensureClientAccount } from "@/lib/onboarding/services";

const create = prisma.clientAccount.create as jest.Mock;

beforeEach(() => {
  jest.clearAllMocks();
  create.mockResolvedValue({ id: "c1" });
});

describe("clientAccountCreateSchema", () => {
  it("stores the chosen agency", () => {
    const parsed = clientAccountCreateSchema.parse({ businessName: "Acme", agencyId: "a1" });
    expect(parsed.agencyId).toBe("a1");
  });

  it("requires an agency", () => {
    expect(clientAccountCreateSchema.safeParse({ businessName: "Acme" }).success).toBe(false);
  });

  it("the general update path can't move a client between agencies", () => {
    expect(clientAccountPatchSchema.parse({ agencyId: "a1" })).not.toHaveProperty("agencyId");
  });
});

describe("ensureClientAccount", () => {
  it("passes agencyId through on create", async () => {
    await ensureClientAccount({ businessName: "Acme", agencyId: "a1" });
    expect(create.mock.calls[0][0].data.agencyId).toBe("a1");
  });

  it("sets the house agency explicitly when none is given", async () => {
    await ensureClientAccount({ businessName: "Acme" });
    expect(create.mock.calls[0][0].data.agencyId).toBe(HOUSE_AGENCY_ID);
  });
});

describe("newClientEmailError", () => {
  it("allows a white-label new client with no email", () => {
    expect(newClientEmailError("", "WHITE_LABEL")).toBeNull();
  });

  it("still rejects a malformed email for a white-label client", () => {
    expect(newClientEmailError("nope", "WHITE_LABEL")).not.toBeNull();
  });

  it("still requires email for a house new client", () => {
    expect(newClientEmailError("", "HOUSE")).not.toBeNull();
    expect(newClientEmailError("a@b.com", "HOUSE")).toBeNull();
  });
});
